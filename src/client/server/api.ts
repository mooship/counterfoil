import { hc } from 'hono/client';
import type { Api, ApiError } from '#api/client-type.ts';
import { m } from '../paraglide/messages.js';
import { messageFor } from './refusals.ts';
import { fetchWithSession } from './session.ts';

/** What went wrong before the server could say anything itself. */
const unanswered = {
  unreachable: m.failure_unreachable,
  bad_answer: m.failure_bad_answer,
} as const;

type Unanswered = { code: keyof typeof unanswered; message: string };
type ErrorOf<Body> = Body extends { error: infer Known } ? Known : never;

export type Answer<Body> =
  | { ok: true; value: Exclude<Body, { error: unknown }> }
  | { ok: false; error: ErrorOf<Body> | ApiError | Unanswered };

/** Every request there is about the library, to be sent through `ask`. */
export const api = hc<Api>('/api', { fetch: fetchWithSession });

const failed = (code: keyof typeof unanswered) =>
  ({ ok: false, error: { code, message: unanswered[code]() } }) as const;

/**
 * Waits for an answer and never throws. `ok` means that all of it was done. A refused write
 * is an error, with the records as they are now. If only some of a batch was refused, the
 * code is `not_all_saved`, and `items` says what became of each.
 */
export async function ask<Reply extends { json(): Promise<unknown> }>(
  request: Promise<Reply>,
): Promise<Answer<Awaited<ReturnType<Reply['json']>>>> {
  const response = await request.catch(() => null);
  if (!response) return failed('unreachable');
  // Something in front of the server may answer for it, with a page of its own.
  const body = await response.json().catch(() => null);
  if (typeof body !== 'object' || body === null) return failed('bad_answer');
  if (!('error' in body)) return { ok: true, value: body as never };
  const error = body.error as { code?: string; message: string };
  const answer = { ok: false, error: { ...error, message: messageFor(error) } };
  return answer as Answer<Awaited<ReturnType<Reply['json']>>>;
}
