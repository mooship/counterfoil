import { onlineManager, type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { checkSession, endSession, type Session, useShownLibrary } from '../server/queries.ts';
import { refreshLibrary } from '../server/write.ts';
import { stateOf } from './change.ts';
import { keepLibrary } from './kept-library.ts';
import { mayBeIn, noteEnded } from './owner.ts';
import { followTabs, isAtRisk, ownerNow, queueNow, readHeld } from './queue.ts';

/** Apart from the first load, as there is seldom anything to send. */
const loadSender = () => import('./send.ts');

async function sendWhatWaits(client: QueryClient): Promise<void> {
  await readHeld();
  if (!queueNow().some((change) => stateOf(change) === 'waiting')) return;
  // Without its code nothing is lost, and the next return to the app tries again.
  await loadSender().then(
    ({ flush }) => flush(client),
    () => {},
  );
}

/** How often it is looked at whether the sign-in has run out, for an app that is never left. */
const LOOK_EVERY = 60_000;

let returning: Promise<void> | undefined;

/** Looked at again, which a phone may say in several ways at once. */
function comeBack(client: QueryClient): void {
  // The event that says so can be missed while the app is asleep.
  onlineManager.setOnline(navigator.onLine);
  if (returning) return;
  returning = checkSession(client)
    .catch(() => {
      // No answer says nothing about the session, but it does not last for ever.
      if (!mayBeIn(ownerNow())) endSession(client);
    })
    .then(() => sendWhatWaits(client))
    .finally(() => {
      returning = undefined;
    });
}

/**
 * Keeps the library on the device while the owner is signed in, and sends what waits: at the
 * start, on return to the app, and when the connection is back.
 */
export function useOffline(session: Session | undefined): void {
  const client = useQueryClient();
  const library = useShownLibrary();

  useEffect(() => {
    if (session === 'ended') void noteEnded();
    if (session !== 'in' || library === undefined) return;
    const stopKeeping = keepLibrary(client, library);
    const stopFollowing = followTabs(() => void refreshLibrary(client));
    const back = () => comeBack(client);
    const leaving = (event: BeforeUnloadEvent) => {
      // Else it is all on the device, and there is nothing to lose.
      if (isAtRisk()) event.preventDefault();
    };
    const shown = () => document.visibilityState === 'visible' && back();
    const restored = (event: PageTransitionEvent) => event.persisted && back();
    const looking = setInterval(() => !mayBeIn(ownerNow()) && back(), LOOK_EVERY);
    void sendWhatWaits(client);
    addEventListener('focus', back);
    addEventListener('pageshow', restored);
    addEventListener('online', back);
    document.addEventListener('visibilitychange', shown);
    addEventListener('beforeunload', leaving);
    return () => {
      stopKeeping();
      stopFollowing();
      clearInterval(looking);
      removeEventListener('focus', back);
      removeEventListener('pageshow', restored);
      removeEventListener('online', back);
      document.removeEventListener('visibilitychange', shown);
      removeEventListener('beforeunload', leaving);
    };
  }, [client, session, library]);
}
