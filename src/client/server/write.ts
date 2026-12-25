import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { RequestFailed } from '../sign-in/requests.ts';
import { ask } from './api.ts';
import { sessionQuery } from './queries.ts';
import { messageFor } from './refusals.ts';

/** After a write that can have changed anything. What is on the screen is asked for again now. */
export const refreshLibrary = (client: QueryClient): Promise<void> =>
  client.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] !== sessionQuery.queryKey[0],
  });

/** These say nothing of whether the write was done, so it may be sent again as the same one. */
const undecided = new Set<string>(['unreachable', 'bad_answer', 'internal']);

/** Whether it is not known if the write was done. */
export const isUndecided = (error: unknown) => undecided.has((error as { code: string }).code);

/**
 * Sends a write with a key, so that one whose answer was lost is not done twice when the owner
 * tries again. Once the server has decided, done or refused, the library is read again.
 */
export function useWrite() {
  const client = useQueryClient();
  const last = useRef<{ request: string; key: string }>(null);

  return async function write<Reply extends { json(): Promise<unknown> }>(
    request: object,
    send: (header: { 'Idempotency-Key': string }) => Promise<Reply>,
  ) {
    const text = JSON.stringify(request);
    if (last.current?.request !== text) last.current = { request: text, key: crypto.randomUUID() };
    const answer = await ask(send({ 'Idempotency-Key': last.current.key }));
    const code = answer.ok ? undefined : (answer.error as { code: string }).code;
    if (code === undefined || !undecided.has(code)) {
      last.current = null;
      await refreshLibrary(client);
    }
    return answer;
  };
}

/** For an answer that is needed. A refusal is thrown in the words of this app. */
export function refusalOf(error: unknown): RequestFailed {
  const refusal = error as { code: string; message: string };
  return new RequestFailed({ ...refusal, message: messageFor(refusal) });
}
