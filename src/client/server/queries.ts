import { onlineManager, QueryClient, queryOptions } from '@tanstack/react-query';
import { isSignedIn } from '../sign-in/requests.ts';
import { type Answer, api, ask } from './api.ts';
import { clearDevice } from './device.ts';
import { messageFor } from './refusals.ts';

/** `out` until someone signs in, and `ended` when the server stops knowing who did. */
export type Session = 'in' | 'out' | 'ended';

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async (): Promise<Session> => ((await isSignedIn()) ? 'in' : 'out'),
  // Changed only by signing in, signing out and a refusal, never by asking again.
  staleTime: Number.POSITIVE_INFINITY,
  // Asked even offline, so that the page does not wait for a connection to show anything.
  networkMode: 'always',
  // Where the server could not be asked, the return of the network is worth another try.
  refetchOnReconnect: true,
});

/** Signed out, and nothing of the library or of the owner's choices left behind. */
export function leaveSession(client: QueryClient): void {
  client.setQueryData(sessionQuery.queryKey, 'out');
  client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0] });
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

const firstStubs = () => answered(ask(api.stubs.search.$post({ json: {} })));

export type ListedStub = Awaited<ReturnType<typeof firstStubs>>['items'][number];

/** The first page of the library. */
export const stubsQuery = queryOptions({ queryKey: ['stubs'], queryFn: firstStubs });

const readTitle = (id: string) =>
  // Encoded, so that no ID can lead to another address of the server.
  answered(ask(api.titles[':id'].$get({ param: { id: encodeURIComponent(id) } })));

export type TitleEntry = Awaited<ReturnType<typeof readTitle>>;

export const titleQuery = (id: string) =>
  queryOptions({ queryKey: ['titles', id], queryFn: () => readTitle(id) });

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
