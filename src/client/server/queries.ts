import {
  infiniteQueryOptions,
  keepPreviousData,
  onlineManager,
  QueryClient,
  queryOptions,
} from '@tanstack/react-query';
import type { StubFilter } from '#domain/stub-filter.ts';
import { restoreLibrary } from '../offline/kept-library.ts';
import { readOwner } from '../offline/owner.ts';
import { forgetDevice } from '../offline/queue.ts';
import { isSignedIn } from '../sign-in/requests.ts';
import { type Answer, api, ask } from './api.ts';
import { clearDevice } from './device.ts';
import { messageFor } from './refusals.ts';

/** `out` until someone signs in, and `ended` when the server stops knowing who did. */
export type Session = 'in' | 'out' | 'ended';

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async ({ client, queryKey }): Promise<Session> => {
    const asked = isSignedIn();
    // Handled below, but perhaps only once the device has answered.
    asked.catch(() => {});
    const owner = await readOwner();
    // The library was left open here, and is shown without waiting for the server.
    if (owner && !owner.hasEnded && (await restoreLibrary(client))) {
      asked.then(
        (isIn) =>
          !isIn && client.setQueryData<Session>(queryKey, (now) => (now === 'in' ? 'ended' : now)),
        // No answer says nothing about the session.
        () => {},
      );
      return 'in';
    }
    if (await asked) return 'in';
    // What waits here is kept behind the sign-in, which offers to clear it.
    return owner ? 'ended' : 'out';
  },
  // Changed only by signing in, signing out and a refusal, never by asking again.
  staleTime: Number.POSITIVE_INFINITY,
  // Asked even offline, so that the page does not wait for a connection to show anything.
  networkMode: 'always',
  // Where the server could not be asked, the return of the network is worth another try.
  refetchOnReconnect: true,
});

/**
 * Signed out, and nothing of the library or of the owner's choices left behind. What can be seen
 * goes at once, and what is on the device by the time that this is done.
 */
export function leaveSession(client: QueryClient): Promise<void> {
  client.setQueryData(sessionQuery.queryKey, 'out');
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0] });
  clearDevice();
  return forgetDevice();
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
const stubsPage = (filter: StubFilter, after: string | null, signal: AbortSignal) =>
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

export const pagesOf = (filter: StubFilter) => ({
  queryFn: ({ pageParam, signal }: { pageParam: string | null; signal: AbortSignal }) =>
    stubsPage(filter, pageParam, signal),
  initialPageParam: null as string | null,
  getNextPageParam: ({ next }: { next: string | null }) => next,
});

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

/** Asked for on its own, as what is being watched may be far down a long library. */
export const watchingQuery = queryOptions({
  queryKey: ['stubs', 'watching'],
  queryFn: ({ signal }) => stubsPage({ statuses: ['watching'] }, null, signal),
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
export const catalogueQuery = (text: string) =>
  queryOptions({
    queryKey: ['catalogue', text],
    queryFn: ({ signal }) =>
      answered(ask(api.catalogue.search.$post({ json: { text } }, { init: { signal } }))),
    staleTime: 5 * 60 * 1000,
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
