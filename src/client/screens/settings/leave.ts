import type { QueryClient } from '@tanstack/react-query';
import { leaveSession } from '../../server/queries.ts';
import { announceSignOut } from '../../server/sign-out-channel.ts';

/** Once the server has ended the session of this browser: here, and in its other tabs. */
export async function leaveHere(client: QueryClient): Promise<void> {
  await leaveSession(client);
  announceSignOut();
}
