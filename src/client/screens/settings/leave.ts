import type { QueryClient } from '@tanstack/react-query';
import { noteLeaving } from '../../server/device.ts';
import { leaveSession } from '../../server/queries.ts';
import { announceSignOut } from '../../server/sign-out-channel.ts';

/** Once the server has ended the session of this browser: here, and in its other tabs. */
export function leaveHere(client: QueryClient): void {
  // What could not be cleared is said by the sign-in page, which offers to try again.
  leaveSession(client).catch(() => {});
  announceSignOut();
}

/**
 * Has the server end this browser's session with `end`, and then leaves. Noted first, so that
 * the next start clears the device if the page dies in between.
 */
export async function endAndLeave(client: QueryClient, end: () => Promise<void>): Promise<void> {
  noteLeaving(true);
  try {
    await end();
  } catch (error) {
    noteLeaving(false);
    throw error;
  }
  leaveHere(client);
}
