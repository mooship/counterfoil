import type { QueryClient } from '@tanstack/react-query';
import { activeQuery, sessionQuery, watchedQuery } from '../server/queries.ts';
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
  if (!window.ahead) return;
  const limit = new Promise<void>((resolve) => setTimeout(resolve, LIMIT_MS));
  await Promise.race([takeIn(client), limit]);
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
