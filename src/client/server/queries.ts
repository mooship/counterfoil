import { QueryClient, queryOptions } from '@tanstack/react-query';
import { isSignedIn } from '../sign-in/requests.ts';
import { type Answer, api, ask } from './api.ts';

/** `out` until someone signs in, and `ended` when the server stops knowing who did. */
export type Session = 'in' | 'out' | 'ended';

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async (): Promise<Session> => ((await isSignedIn()) ? 'in' : 'out'),
  // Changed only by signing in, signing out and a refusal, never by asking again.
  staleTime: Number.POSITIVE_INFINITY,
  // Asked even offline, so that the page does not wait for a connection to show anything.
  networkMode: 'always',
});

/** A refusal or a lost connection, as an error, which is how a query learns of one. */
export class LoadFailure extends Error {}

async function answered<Body>(request: Promise<Answer<Body>>) {
  const answer = await request;
  // Every refusal has a message, which the types of one route's refusals do not all show.
  if (!answer.ok) throw new LoadFailure((answer.error as { message: string }).message);
  return answer.value;
}

const firstStubs = () => answered(ask(api.stubs.search.$post({ json: {} })));

export type ListedStub = Awaited<ReturnType<typeof firstStubs>>['items'][number];

/** The first page of the library. */
export const stubsQuery = queryOptions({ queryKey: ['stubs'], queryFn: firstStubs });

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // `ask` has said what is wrong, and the screen offers to try again. Kept for as long as
      // the page is open, so that a tab that was hidden comes back as it was.
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
    },
  });
}
