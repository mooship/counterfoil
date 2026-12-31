import type { QueryClient } from '@tanstack/react-query';
import { m } from '../../paraglide/messages.js';
import { noteLeaving } from '../../server/device.ts';
import { leaveSession } from '../../server/queries.ts';
import { announceSignOut } from '../../server/sign-out-channel.ts';
import { mustBeOnline, RequestFailed } from '../../sign-in/requests.ts';

/** Once the server has ended the session of this browser: here, and in its other tabs. */
export function leaveHere(client: QueryClient): void {
  // What could not be cleared is said by the sign-in page, which offers to try again.
  leaveSession(client).catch(() => {});
  announceSignOut();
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
  let isSent = false;
  try {
    await end(() => {
      isSent = true;
      noteLeaving(true, 'sign-out');
    });
  } catch (error) {
    if (isSent && !isLost(error)) noteLeaving(false);
    // Said as it is: the sign-out may or may not have been done, and the device will be cleared.
    else if (isSent && isUnheard(error)) {
      throw new RequestFailed({ message: m.sign_out_unsure() }, true);
    }
    throw error;
  }
  leaveHere(client);
}
