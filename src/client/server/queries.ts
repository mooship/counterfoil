import {
  infiniteQueryOptions,
  keepPreviousData,
  onlineManager,
  type Query,
  QueryClient,
  queryOptions,
} from '@tanstack/react-query';
import type { SearchStubs, StubFilter } from '#domain/stub-filter.ts';
import type { StubOrder } from '#domain/stub-order.ts';
import type { TitleKind } from '#domain/title.ts';
import {
  forgetKept,
  forgetRecords,
  forgetWritten,
  noteEnded,
  readHeld,
  withoutTitle,
} from '../offline/device.ts';
import {
  LEFT_KEY,
  OWNER_KEY,
  type ShownOwner,
  WRITTEN_KEY,
  type Written,
} from '../offline/kept.ts';
import { isSignedIn, type SessionAnswer } from '../sign-in/requests.ts';
import { forgetAhead } from './ahead.ts';
import { type Answer, api, ask } from './api.ts';
import { clearDevice, noteLeaving } from './device.ts';
import { messageFor } from './refusals.ts';
import { holdingAnswers, stopHolding } from './session.ts';

/** `out` until someone signs in, and `ended` when the server stops knowing who did. */
export type Session = 'in' | 'out' | 'ended';

const SESSION_KEY = ['session'] as const;

export const sessionQuery = queryOptions({
  queryKey: SESSION_KEY,
  queryFn: async ({ client }): Promise<Session> => {
    // Read before the server is asked, so that a clearing in between is seen.
    const before = readHeld().catch(() => undefined);
    const asked = isSignedIn();
    const check = holdingAnswers(asked.then((answer) => answer !== null));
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
    if (isIn) {
      // Not waited for, as what was held is given as soon as this has answered.
      Promise.all([asked.then((answer) => answer?.details), before]).then(([details, held]) => {
        if (details) noteSignedIn(client, details, held?.left);
      });
      return 'in';
    }
    // What was kept here stays behind the sign-in, which offers to clear it.
    const owner = (await before)?.owner;
    if (!owner) return 'out';
    await noteEnded(owner.sessionId, true).catch(() => {});
    return 'ended';
  },
  // Changed only by signing in, signing out and a refusal, never by asking again.
  staleTime: Number.POSITIVE_INFINITY,
  // Asked even offline, so that the page does not wait for a connection to show anything.
  networkMode: 'always',
  // Where the server could not be asked, the return of the network is worth another try.
  refetchOnReconnect: true,
});

const isOfLibrary = ({ queryKey }: { queryKey: readonly unknown[] }) =>
  queryKey[0] !== SESSION_KEY[0];

/** Drops every answer but the one about the session, and gives up what is being asked for. */
export function dropLibrary(client: QueryClient): void {
  client.removeQueries({ predicate: isOfLibrary });
}

/**
 * Takes a title out of the lists in memory that `which` picks. Set on the query itself, which
 * neither makes a list fresh nor has it written to the device, where this is seen to apart.
 */
function dropTitle(client: QueryClient, titleId: string, which: (query: Query) => boolean) {
  for (const query of client.getQueryCache().findAll({ queryKey: ['stubs'] })) {
    if (query.state.data === undefined || !which(query)) continue;
    query.setState({ data: withoutTitle(query.state.data, titleId) });
  }
}

const isUnseen = (query: Query) => !query.isActive();

/**
 * Makes what a write may have changed old, and asks again now for what is on the screen. A list
 * that is not on the screen loses the title of a write to one at once, and one that is when its
 * reread fails.
 */
function outdate(client: QueryClient, of: Written['of']): Promise<void> {
  if (of === undefined) client.removeQueries({ queryKey: WHOLE_KEY });
  if (of) {
    dropTitle(client, of, isUnseen);
    // A read that is on its way may hold the title as it was.
    client
      .cancelQueries({ queryKey: ['stubs'], type: 'inactive' })
      .then(() => dropTitle(client, of, isUnseen));
  }
  const read = client.invalidateQueries({
    predicate: (query) => isOfLibrary(query) && String(query.queryKey) !== String(WHOLE_KEY),
  });
  if (of) read.then(() => dropTitle(client, of, (query) => query.state.isInvalidated));
  return read;
}

/**
 * After a write. What it may have deleted goes from the device at once, and what is on the
 * screen is asked for again now. The rest, and the word to other tabs, is for offline/keep.ts.
 */
export function refreshLibrary(client: QueryClient, of?: Written['of']): Promise<void> {
  // Without room, or in a browser that keeps nothing, there is nothing to take away.
  forgetWritten(of)
    .catch(() => forgetRecords().then(() => undefined))
    .catch(() => undefined)
    .then((count) => client.setQueryData<Written>(WRITTEN_KEY, { of, count }));
  return outdate(client, of);
}

/** The same for a write of another tab, which has seen to the device. */
export function noteWrittenElsewhere(client: QueryClient, { of, count }: Written): void {
  outdate(client, of).catch(() => {});
  client.setQueryData<Written>(WRITTEN_KEY, { of, count, isElsewhere: true });
}

/** Drops what is loaded of a library that was kept, and forgets whose it was. */
function dropShown(client: QueryClient) {
  if (client.getQueryData(OWNER_KEY) === undefined) return;
  client.resetQueries({ predicate: isOfLibrary });
  client.removeQueries({ queryKey: OWNER_KEY });
}

/**
 * Notes whose library this is, and drops what is loaded if it was another one's. Returns
 * whether the answer said so: without it, or until when, nothing is kept.
 */
function noteSignedIn(client: QueryClient, answer: SessionAnswer, left: string | undefined) {
  const { sessionId, library, expiresAt = '', now = '' } = answer;
  // By the server's clock for how long there is, so that a wrong clock here changes nothing.
  const endsAt = Date.now() + Date.parse(expiresAt) - Date.parse(now);
  if (!sessionId || !library || Number.isNaN(endsAt)) {
    forgetKept().catch(() => {});
    dropShown(client);
    return false;
  }
  const before = client.getQueryData<ShownOwner>(OWNER_KEY);
  if (before && before.library !== library) client.resetQueries({ predicate: isOfLibrary });
  const owner: ShownOwner = { library, sessionId, endsAt, left, isConfirmed: true };
  client.setQueryData(OWNER_KEY, owner);
  return true;
}

/** The session is over for this page, which hides the library and keeps what was typed. */
export function endSession(client: QueryClient, isRefused: boolean): void {
  if (client.getQueryData(SESSION_KEY) !== 'in') return;
  client.setQueryData(SESSION_KEY, 'ended');
  const sessionId = client.getQueryData<ShownOwner>(OWNER_KEY)?.sessionId;
  noteEnded(sessionId, isRefused).catch(() => {});
}

/**
 * Asks the server who is signed in, for a page that did not wait to hear it. Returns whether
 * it said whose library this is.
 */
export async function confirmSession(client: QueryClient): Promise<boolean> {
  const before = readHeld().catch(() => undefined);
  let answer: Awaited<ReturnType<typeof isSignedIn>>;
  try {
    answer = await isSignedIn();
  } catch {
    // No answer says nothing about the session, but it does not last for ever.
    const owner = client.getQueryData<ShownOwner>(OWNER_KEY);
    if (owner && owner.endsAt <= Date.now()) endSession(client, false);
    return false;
  }
  if (answer) return noteSignedIn(client, await answer.details, (await before)?.left);
  endSession(client, true);
  return false;
}

/** For after signing in: what is loaded of a kept library is shown only if it is this one. */
export async function confirmOrDrop(client: QueryClient): Promise<void> {
  if (!(await confirmSession(client))) dropShown(client);
}

/**
 * Clears what the browser has, noting until it is done that it is being cleared, so that the
 * next start finishes it. Rejects if something was left.
 */
export async function forgetDevice(client: QueryClient): Promise<void> {
  clearDevice();
  noteLeaving(true);
  try {
    await forgetKept();
  } catch (error) {
    client.setQueryData(LEFT_KEY, true);
    throw error;
  }
  noteLeaving(false);
  client.setQueryData(LEFT_KEY, false);
}

/**
 * Signed out, and nothing of the library or of the owner's choices left behind. What can be seen
 * goes at once, and what is on the device by the time that this is done.
 */
export function leaveSession(client: QueryClient): Promise<void> {
  // A check that is still on its way is given up, so that its yes cannot undo this. Reset, and
  // not cancelled, which would put back what was there before, after the fact.
  client.getQueryCache().find({ queryKey: sessionQuery.queryKey })?.reset();
  stopHolding();
  forgetAhead();
  client.setQueryData(sessionQuery.queryKey, 'out');
  client.removeQueries({ queryKey: OWNER_KEY });
  dropLibrary(client);
  return forgetDevice(client);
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

/** Where the whole library is, as last read for use without a connection (offline/keep.ts). */
export const WHOLE_KEY = ['stubs', 'whole'] as const;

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
