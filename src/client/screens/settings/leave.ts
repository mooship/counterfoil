import type { QueryClient } from '@tanstack/react-query';
import { noteLeaving } from '../../server/device.ts';
import { leaveSession } from '../../server/queries.ts';
import { announceSignOut } from '../../server/sign-out-channel.ts';
import { RequestFailed } from '../../sign-in/requests.ts';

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

/**
 * Has the server end this browser's session with `end`, and then leaves. `end` calls `sending`
 * before it asks, so that the next start clears the device if the page dies, or if the answer
 * is lost, and nothing says whether the session ended.
 */
export async function endAndLeave(
  client: QueryClient,
  end: (sending: () => void) => Promise<void>,
): Promise<void> {
  let isSent = false;
  try {
    await end(() => {
      isSent = true;
      noteLeaving(true);
    });
  } catch (error) {
    if (isSent && !isLost(error)) noteLeaving(false);
    throw error;
  }
  leaveHere(client);
}
