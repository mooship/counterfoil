import type { QueryClient } from '@tanstack/react-query';
import { m } from '../../paraglide/messages.js';
import { noteLeaving, wasLeaving } from '../../server/device.ts';
import { leaveSession } from '../../server/queries.ts';
import { announceSignOut } from '../../server/sign-out-channel.ts';
import { mustBeOnline, RequestFailed } from '../../sign-in/requests.ts';

/** Once the server has ended the session of this browser: here, and in its other tabs. */
export function leaveHere(client: QueryClient): void {
  // What could not be cleared is said by the sign-in page, which offers to try again.
  leaveSession(client).catch(() => {});
  announceSignOut();
}

/** Marks the device to be cleared, and gives what takes back this mark and no earlier one. */
export function markLeaving(why?: 'sign-out'): () => void {
  const before = wasLeaving();
  noteLeaving(true, why);
  return () => noteLeaving(before !== null, before === 'sign-out' ? before : 'yes');
}

/** Whether it is not known if the server did what was asked. */
const isLost = (error: unknown) =>
  error instanceof RequestFailed &&
  // Turned away for asking too often: by what counts attempts, which may not be this server.
  (error.mayPass || !error.failure.code || error.failure.code === 'too_many_attempts');

/** Whether the server itself said nothing. */
const isUnheard = (error: unknown) => error instanceof RequestFailed && !error.failure.code;

/**
 * Has the server end this browser's session with `end`, and then leaves. `end` calls `sending`
 * before it asks, so that the next start clears the device if the page dies, or if the answer
 * is lost, and nothing says whether the session ended.
 */
export async function endAndLeave(
  client: QueryClient,
  end: (sending: () => void) => Promise<void>,
): Promise<void> {
  // Before anything is noted: without a connection nothing is sent, and nothing may change.
  await mustBeOnline();
  /** Set once the request is sent. */
  let unmark: (() => void) | undefined;
  try {
    await end(() => {
      unmark = markLeaving('sign-out');
    });
  } catch (error) {
    if (unmark && !isLost(error)) unmark();
    // Said as it is: the sign-out may or may not have been done, and the device will be cleared.
    else if (unmark && isUnheard(error)) {
      throw new RequestFailed({ message: m.sign_out_unsure() }, true);
    }
    throw error;
  }
  leaveHere(client);
}
