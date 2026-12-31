import type { QueryClient } from '@tanstack/react-query';
import { restoreLibrary } from '../offline/kept.ts';
import { wasLeaving } from '../server/device.ts';
import {
  activeQuery,
  confirmSession,
  forgetDevice,
  sessionQuery,
  watchedQuery,
} from '../server/queries.ts';
import { keepParting } from '../sign-in/parting.ts';
import { readOrder } from './list-layout.ts';

/** How long the app waits to be drawn, at most. Nobody sees so short a wait. */
const LIMIT_MS = 100;

/**
 * Takes in what public/theme.js asked for, before anything is drawn. On a slow network the answers
 * are there before the app is, and the first thing drawn is then the library itself: blank tickets
 * would stay for 300 ms, as React takes no fallback away sooner. What has not come by then is
 * waited for on the screen.
 */
export async function openLibrary(client: QueryClient): Promise<void> {
  // Whatever the device does, the app is drawn.
  await openKept(client).catch(() => {});
  if (!window.ahead) return;
  const limit = new Promise<void>((resolve) => setTimeout(resolve, LIMIT_MS));
  await Promise.race([takeIn(client), limit]);
}

/**
 * Draws what is on the device without waiting for the server, which is then asked. A sign-out
 * that the page did not live to finish is finished first.
 */
async function openKept(client: QueryClient): Promise<void> {
  const leaving = wasLeaving();
  if (leaving) {
    // What could not be cleared is said by the sign-in page, and tried again from there.
    await forgetDevice(client)
      .then(() => leaving === 'sign-out' && keepParting('cleared'))
      .catch(() => {});
    return;
  }
  const kept = await restoreLibrary(client).catch(() => false);
  if (kept === true) {
    client.setQueryData(sessionQuery.queryKey, 'in');
    confirmSession(client);
    // Without a connection there is no server to say that the session is over, and the sign-in
    // page must still offer to clear this device.
  } else if (kept && !navigator.onLine) client.setQueryData(sessionQuery.queryKey, kept);
}

/** First whether there is a session, as nothing may be used, or asked for, without one. */
async function takeIn(client: QueryClient): Promise<void> {
  await client.prefetchQuery(sessionQuery);
  if (client.getQueryData(sessionQuery.queryKey) !== 'in') return;
  await Promise.all([
    client.prefetchInfiniteQuery(activeQuery()),
    client.prefetchInfiniteQuery(watchedQuery(undefined, readOrder())),
  ]);
}
