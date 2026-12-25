import type { QueryClient } from '@tanstack/react-query';
import { RequestFailed } from '../sign-in/requests.ts';
import { sessionQuery } from './queries.ts';
import { messageFor } from './refusals.ts';

/** After a write that can have changed anything. What is on the screen is asked for again now. */
export const refreshLibrary = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0],
  });

/** For an answer that is needed. A refusal is thrown in the words of this app. */
export function refusalOf(error: unknown): RequestFailed {
  const refusal = error as { code: string; message: string };
  return new RequestFailed({ ...refusal, message: messageFor(refusal) });
}
