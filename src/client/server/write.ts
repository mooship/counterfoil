import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import type { Written } from '../offline/kept.ts';
import { m } from '../paraglide/messages.js';
import { RequestFailed } from '../sign-in/requests.ts';
import { doubtLibrary, refreshLibrary } from './after-write.ts';
import { ask } from './api.ts';
import { messageFor } from './refusals.ts';

/** These say nothing of whether the write was done, so it may be sent again as the same one. */
const undecided = new Set<string>(['unreachable', 'bad_answer', 'internal']);

type Failed = { code: string; mayBeDone?: boolean };

/** Whether it is not known if the write was done. */
export const isUndecided = (error: unknown) =>
  undecided.has((error as Failed).code) || (error as Failed).mayBeDone === true;

/**
 * Sends a write with a key, so that one whose answer was lost is not done twice when the owner
 * tries again. What becomes of the library that is kept is decided here, for every write:
 *
 * - without a connection nothing is sent, so nothing has changed and nothing is touched;
 * - once the server has decided, done or refused, the library is read again: of the whole of it
 *   only the title `of`, where the write is to one;
 * - sent and not answered, it is kept, noted as in doubt, and read again at the next contact.
 */
export function useWrite() {
  const client = useQueryClient();
  const last = useRef<{ request: string; key: string }>(null);

  return async function write<Reply extends { json(): Promise<unknown> }>(
    request: object,
    send: (header: { 'Idempotency-Key': string }) => Promise<Reply>,
    of?: Written['of'],
  ) {
    const text = JSON.stringify(request);
    if (!navigator.onLine) {
      // An earlier try of the same one may still have been done.
      const mayBeDone = last.current?.request === text;
      const error = { code: 'offline', message: m.failure_offline(), mayBeDone };
      return { ok: false as const, error };
    }
    if (last.current?.request !== text) last.current = { request: text, key: crypto.randomUUID() };
    const answer = await ask(send({ 'Idempotency-Key': last.current.key }));
    const code = answer.ok ? undefined : (answer.error as Failed).code;
    if (code === undefined || !undecided.has(code)) {
      last.current = null;
      await refreshLibrary(client, of);
    } else await doubtLibrary(client);
    return answer;
  };
}

/** For an answer that is needed. A refusal is thrown in the words of this app. */
export function refusalOf(error: unknown): RequestFailed {
  const refusal = error as { code: string; message: string };
  return new RequestFailed({ ...refusal, message: messageFor(refusal) });
}
