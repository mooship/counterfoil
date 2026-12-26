import type { QueryClient } from '@tanstack/react-query';
import { ownerNow } from '../../offline/queue.ts';
import { noteLeaving } from '../../server/device.ts';
import { leaveSession } from '../../server/queries.ts';
import { announceSignOut } from '../../server/sign-out-channel.ts';

/**
 * Has the server end the session of this browser with `end`, and then leaves: here, and in its
 * other tabs. Noted first, so that it is finished if the app is closed in between.
 */
export async function leaveHere(client: QueryClient, end: () => Promise<unknown>): Promise<void> {
  const sessionId = ownerNow()?.sessionId;
  noteLeaving(true);
  try {
    await end();
  } catch (error) {
    noteLeaving(false);
    throw error;
  }
  // What was left behind is said on the page that comes now, with a way to try again.
  await leaveSession(client, sessionId).catch(() => {});
  announceSignOut(sessionId);
}
