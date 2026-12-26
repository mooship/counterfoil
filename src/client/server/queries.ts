import {
  infiniteQueryOptions,
  keepPreviousData,
  onlineManager,
  QueryClient,
  type QueryKey,
  queryOptions,
  skipToken,
  useQuery,
} from '@tanstack/react-query';
import type { StubFilter } from '#domain/stub-filter.ts';
import { restoreLibrary } from '../offline/kept-library.ts';
import { askOwner, mayBeIn, noteRunOut } from '../offline/owner.ts';
import { forgetDevice, type Owner, ownerNow, queueNow, readHeld } from '../offline/queue.ts';
import { type Answer, api, ask } from './api.ts';
import { clearDevice, noteLeaving, wasLeaving } from './device.ts';
import { messageFor } from './refusals.ts';

/** `out` until someone signs in, and `ended` when the server stops knowing who did. */
export type Session = 'in' | 'out' | 'ended';

const SESSION = ['session'] as const;

export const sessionQuery = queryOptions({
  queryKey: SESSION,
  queryFn: async ({ client }): Promise<Session> => {
    const asked = checkSession(client);
    // Handled below, but perhaps only once the device has answered.
    asked.catch(() => {});
    await readHeld();
    if (!mayBeIn(ownerNow())) await noteRunOut();
    const owner = ownerNow();
    if (wasLeaving()) {
      // Closed in the middle of signing out. That is finished now, unless it never got through.
      if ((await asked) === null) {
        await leaveSession(client).catch(() => {});
        return 'out';
      }
      noteLeaving(false);
    } else if (mayBeIn(owner) && (await restoreLibrary(client, owner.library))) {
      if (ownerNow()?.library !== owner.library) {
        // The server was faster, and has said that it is another one now.
        client.removeQueries({ predicate: isLibrarys });
        return (await asked) ? 'in' : 'ended';
      }
      // The library was left open here, and is shown without waiting for the server.
      client.setQueryData(shownLibrary, owner.library);
      let hasEnded = false;
      asked.then(
        (now) => {
          hasEnded = now === null;
          // Once this has been answered, or it would be put back by that.
          setTimeout(() => hasEnded && endSession(client));
        },
        // No answer says nothing about the session.
        () => {},
      );
      return 'in';
    }
    if (await asked) return 'in';
    // What waits here is kept behind the sign-in, which offers to clear it.
    return ownerNow() || queueNow().length > 0 ? 'ended' : 'out';
  },
  // Changed only by signing in, signing out and a refusal, never by asking again.
  staleTime: Number.POSITIVE_INFINITY,
  // Asked even offline, so that the page does not wait for a connection to show anything.
  networkMode: 'always',
  // Where the server could not be asked, the return of the network is worth another try.
  refetchOnReconnect: true,
});

/** Whose library the screens show, which is none until that is known. */
const shownLibrary = [...SESSION, 'library'] as const;
export const useShownLibrary = () =>
  useQuery<string>({ queryKey: shownLibrary, queryFn: skipToken }).data;

export function endSession(client: QueryClient): void {
  client.setQueryData<Session>(SESSION, (now) => (now === 'in' ? 'ended' : now));
}

const isLibrarys = ({ queryKey }: { queryKey: QueryKey }) => queryKey[0] !== SESSION[0];

let checking: Promise<Owner | null> | undefined;

/**
 * Asks the server who is signed in, and shows nothing of a library that is not theirs from then
 * on. Null if that is nobody. Rejects if the server cannot say.
 */
export function checkSession(client: QueryClient): Promise<Owner | null> {
  const asked: Promise<Owner | null> = askOwner().then((owner) => {
    // Overtaken by a later one, as by that which follows a sign-in.
    if (checking !== asked) return checking ?? null;
    if (owner === null) {
      endSession(client);
      return null;
    }
    const shown = client.getQueryData(shownLibrary);
    if (shown !== undefined && shown !== owner.library) {
      client.removeQueries({ predicate: isLibrarys });
    }
    client.setQueryData(shownLibrary, owner.library);
    return owner;
  });
  checking = asked;
  asked.catch(() => {
    if (checking === asked) checking = undefined;
  });
  return asked;
}

/** The last answer there was, so that not everything that is sent asks again. */
export const checkedSession = (client: QueryClient) => checking ?? checkSession(client);

/**
 * Signed out, and nothing of the library or of the owner's choices left behind. What can be seen
 * goes at once, and what is on the device by the time that this is done. `sessionId` is the
 * sign-in that ended, if it was not simply whichever there is. Rejects if something was left.
 */
export async function leaveSession(client: QueryClient, sessionId?: string): Promise<void> {
  checking = undefined;
  client.setQueryData(SESSION, 'out');
  client.removeQueries({ predicate: isLibrarys });
  client.removeQueries({ queryKey: shownLibrary });
  clearDevice();
  noteLeaving(true);
  await forgetDevice(sessionId);
  noteLeaving(false);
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
