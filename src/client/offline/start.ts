import type { QueryClient } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { type Session, sessionQuery } from '../server/queries.ts';
import { refreshLibrary } from '../server/write.ts';
import { type Change, stateOf } from './change.ts';
import { dropLibrary, keepLibrary } from './kept-library.ts';
import { isSameLibrary, noteEnded } from './owner.ts';
import { amendQueue, followTabs, isKeptNow, queueNow, readQueue } from './queue.ts';

/** Apart from the first load, as there is seldom anything to send. */
const loadSender = () => import('./send.ts');

/** Kept for the owner to see and drop, as it says nothing about the library that is here now. */
const ofAnother = (change: Change): Change =>
  stateOf(change) === 'unknown'
    ? change
    : { ...change, refusal: { code: 'other_library', message: '' } };

/** For each time the session is in: whether what is on the device belongs to this library. */
let checked: Promise<boolean> | undefined;

/** Must be true before anything is sent. False while the server cannot be asked. */
export async function isReady(client: QueryClient): Promise<boolean> {
  checked ??= isSameLibrary().then(async (isSame) => {
    if (isSame) return true;
    await amendQueue((queue) => queue.map(ofAnother));
    await dropLibrary();
    await client.resetQueries({ predicate: ({ queryKey }) => queryKey[0] !== 'session' });
    return true;
  });
  const asked = checked;
  return asked.catch(() => {
    if (checked === asked) checked = undefined;
    return false;
  });
}

const isWaiting = (change: Change) => stateOf(change) === 'waiting';

async function sendWhatWaits(client: QueryClient) {
  if (client.getQueryData(sessionQuery.queryKey) !== 'in') return;
  if (!(await isReady(client))) return;
  if (!(await readQueue()).some(isWaiting)) return;
  // Without its code nothing is lost, and the next return to the app tries again.
  await loadSender().then(
    ({ flush }) => flush(client),
    () => {},
  );
}

/**
 * Keeps the library on the device while the owner is signed in, and sends what waits: at the
 * start, on return to the app, and when the connection is back.
 */
export function useOffline(session: Session | undefined): void {
  const client = useQueryClient();

  useEffect(() => {
    // Shown, and warned of before it is lost, whether or not any of it can be sent.
    if (session !== undefined) void readQueue();
    if (session === 'ended') void noteEnded();
    if (session !== 'in') return;
    const stopKeeping = keepLibrary(client);
    const stopFollowing = followTabs(() => void refreshLibrary(client));
    const send = () => void sendWhatWaits(client);
    const leaving = (event: BeforeUnloadEvent) => {
      // Else it is all on the device, and there is nothing to lose.
      if (!isKeptNow() && queueNow().length > 0) event.preventDefault();
    };
    const shown = () => document.visibilityState === 'visible' && send();
    send();
    addEventListener('focus', send);
    addEventListener('pageshow', send);
    addEventListener('online', send);
    document.addEventListener('visibilitychange', shown);
    addEventListener('beforeunload', leaving);
    return () => {
      checked = undefined;
      stopKeeping();
      stopFollowing();
      removeEventListener('focus', send);
      removeEventListener('pageshow', send);
      removeEventListener('online', send);
      document.removeEventListener('visibilitychange', shown);
      removeEventListener('beforeunload', leaving);
    };
  }, [client, session]);
}
