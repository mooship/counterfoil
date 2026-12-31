import {
  infiniteQueryOptions,
  keepPreviousData,
  onlineManager,
  QueryClient,
  queryOptions,
} from '@tanstack/react-query';
import type { SearchStubs, StubFilter } from '#domain/stub-filter.ts';
import type { StubOrder } from '#domain/stub-order.ts';
import type { TitleKind } from '#domain/title.ts';
import { isSignedIn } from '../sign-in/requests.ts';
import { forgetAhead } from './ahead.ts';
import { type Answer, api, ask } from './api.ts';
import { clearDevice } from './device.ts';
import { messageFor } from './refusals.ts';
import { holdingAnswers, stopHolding } from './session.ts';

/** `out` until someone signs in, and `ended` when the server stops knowing who did. */
export type Session = 'in' | 'out' | 'ended';

const SESSION_KEY = ['session'] as const;

export const sessionQuery = queryOptions({
  queryKey: SESSION_KEY,
  queryFn: async ({ client }): Promise<Session> => {
    const check = holdingAnswers(isSignedIn());
    // What was asked for beside a check that failed is never answered, so it is dropped as the
    // next one starts, and asked for again. Here, as that may be before anything is drawn.
    if (client.getQueryData(SESSION_KEY) === undefined) dropLibrary(client);
    // Without a yes, what was asked for ahead was refused or cannot be trusted, and nobody who
    // signs in afterwards may be given it.
    let isIn = false;
    try {
      isIn = await check;
    } finally {
      if (!isIn) forgetAhead();
    }
    return isIn ? 'in' : 'out';
  },
  // Changed only by signing in, signing out and a refusal, never by asking again.
  staleTime: Number.POSITIVE_INFINITY,
  // Asked even offline, so that the page does not wait for a connection to show anything.
  networkMode: 'always',
  // Where the server could not be asked, the return of the network is worth another try.
  refetchOnReconnect: true,
});

/** Drops every answer but the one about the session, and gives up what is being asked for. */
export function dropLibrary(client: QueryClient): void {
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0] });
}

/** Signed out, and nothing of the library or of the owner's choices left behind. */
export function leaveSession(client: QueryClient): void {
  // A check that is still on its way is given up, so that its yes cannot undo this. Reset, and
  // not cancelled, which would put back what was there before, after the fact.
  client.getQueryCache().find({ queryKey: sessionQuery.queryKey })?.reset();
  stopHolding();
  forgetAhead();
  client.setQueryData(sessionQuery.queryKey, 'out');
  dropLibrary(client);
  clearDevice();
}

/** Forgets the failures, so that they are asked for again. What did load is kept. */
export function resetFailed(client: QueryClient): void {
  client.resetQueries({
    predicate: ({ state }) => state.status === 'error' && state.data === undefined,
  });
}

/** A refusal or a lost connection, as an error, which is how a query learns of one. */
export class LoadFailure extends Error {
  readonly code: string | undefined;

  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

/** The value of an answer, or its refusal as an error, for a query. */
export async function answered<Body>(request: Promise<Answer<Body>>) {
  const answer = await request;
  // Every refusal has a message, which the types of one route's refusals do not all show.
  if (!answer.ok) {
    const error = answer.error as { code?: string; message: string };
    throw new LoadFailure(messageFor(error), error.code);
  }
  return answer.value;
}

/** A search is a POST with everything in its body, as none of it belongs in an address. */
type Listed = StubFilter & Pick<SearchStubs, 'order'>;

const stubsPage = (filter: Listed, after: string | null, signal: AbortSignal) =>
  answered(
    ask(
      api.stubs.search.$post(
        { json: { ...filter, ...(after !== null && { after }) } },
        // So that a search that has been overtaken is not waited for.
        { init: { signal } },
      ),
    ),
  );

export type ListedStub = Awaited<ReturnType<typeof stubsPage>>['items'][number];

export const pagesOf = (filter: Listed) => ({
  queryFn: ({ pageParam, signal }: { pageParam: string | null; signal: AbortSignal }) =>
    stubsPage(filter, pageParam, signal),
  initialPageParam: null as string | null,
  getNextPageParam: ({ next }: { next: string | null }) => next,
});

/** What Up next keeps what is only saved for later under. */
export const WATCHLIST_KEY = ['stubs', 'want'] as const;

/** The whole library, page by page. */
export const stubsQuery = infiniteQueryOptions({ queryKey: ['stubs'], ...pagesOf({}) });

/**
 * What the server finds. The words that were typed are part of the key, so these answers
 * must stay in memory, and out of anything that is kept on the device.
 */
export const searchQuery = (filter: StubFilter) =>
  infiniteQueryOptions({
    queryKey: ['stubs', 'search', filter],
    ...pagesOf(filter),
    placeholderData: keepPreviousData,
    gcTime: 5 * 60 * 1000,
  });

const within = (kind: TitleKind | undefined) => kind && { kind };

/**
 * What is being watched or paused, which the screen reads on to its end, as it is split into three
 * sections. The first page goes on until it has something for the first of them, below which
 * nothing can be shown while more may come above it.
 */
export const activeQuery = (kind?: TitleKind) => {
  const filter: Listed = { statuses: ['watching', 'paused'], ...within(kind) };
  return infiniteQueryOptions({
    ...pagesOf(filter),
    queryKey: ['stubs', 'active', kind ?? 'all'],
    queryFn: async ({ pageParam, signal }) => {
      let { items, next } = await stubsPage(filter, pageParam, signal);
      while (pageParam === null && next !== null && !items.some(isToWatchOn)) {
        const page = await stubsPage(filter, next, signal);
        items = [...items, ...page.items];
        next = page.next;
      }
      return { items, next };
    },
  });
};

/** Being watched, with something of it left to watch. */
export const isToWatchOn = ({ stub, isUpToDate }: ListedStub): boolean =>
  stub.status === 'watching' && !isUpToDate;

export const watchedQuery = (kind: TitleKind | undefined, order: StubOrder) =>
  infiniteQueryOptions({
    queryKey: ['stubs', 'watched', kind ?? 'all', order],
    ...pagesOf({ statuses: ['watched'], ...within(kind), order }),
  });

export const gaveUpQuery = (kind?: TitleKind) =>
  infiniteQueryOptions({
    queryKey: ['stubs', 'gave-up', kind ?? 'all'],
    ...pagesOf({ statuses: ['dropped'], ...within(kind), order: 'latest' }),
  });

export const labelsQuery = queryOptions({
  queryKey: ['stubs', 'labels'],
  queryFn: () => answered(ask(api.stubs.labels.$get())),
});

const readTitle = (id: string) =>
  // Encoded, so that no ID can lead to another address of the server.
  answered(ask(api.titles[':id'].$get({ param: { id: encodeURIComponent(id) } })));

export type TitleEntry = Awaited<ReturnType<typeof readTitle>>;

export const titleQuery = (id: string) =>
  queryOptions({ queryKey: ['titles', id], queryFn: () => readTitle(id) });

/**
 * What the catalogues have by a name. The name is part of the key, so like a search these
 * answers stay in memory.
 */
export const catalogueQuery = (text: string, kind?: 'film' | 'series') =>
  queryOptions({
    queryKey: ['catalogue', text, kind],
    queryFn: ({ signal }) => {
      const json = { text, ...(kind && { kind }) };
      return answered(ask(api.catalogue.search.$post({ json }, { init: { signal } })));
    },
    // An answer that a catalogue is missing from is not kept, or it would outlast the failure.
    staleTime: ({ state }) => (state.data?.failures.length ? 0 : 5 * 60 * 1000),
    gcTime: 5 * 60 * 1000,
  });

export type CatalogueMatch = Awaited<
  ReturnType<NonNullable<ReturnType<typeof catalogueQuery>['queryFn']>>
>['matches'][number];

export function createQueryClient(): QueryClient {
  // TanStack assumes a connection until the browser says that one was lost.
  onlineManager.setOnline(navigator.onLine);
  return new QueryClient({
    defaultOptions: {
      // `ask` has said what is wrong, and the screen offers to try again. Kept for as long as
      // the page is open, so that a tab that was hidden comes back as it was.
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
    },
  });
}

/** A page can repeat an item of the one before, if the library changed between them. */
export const itemsOf = <Item>(
  data: { pages: { items: Item[] }[] } | undefined,
  keyOf: (item: Item) => string,
): Item[] => [
  ...new Map(data?.pages.flatMap((page) => page.items).map((item) => [keyOf(item), item])).values(),
];
