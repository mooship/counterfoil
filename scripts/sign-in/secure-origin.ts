/* Shared by the tests of the production build and the journeys, so it needs no test runner. */
import type { Route } from 'playwright';
import type { BuiltServer } from '../built-worker.ts';

/** Answers what a browser asked of the instance's real and secure address with the built Worker. */
export async function answerFromWorker(route: Route, server: Pick<BuiltServer, 'fetch'>) {
  const request = route.request();
  const url = new URL(request.url());
  const body = request.postData();
  const response = await server.fetch(url.pathname + url.search, {
    method: request.method(),
    headers: await request.allHeaders(),
    ...(body !== null && { body }),
    // The browser is to follow it, or not.
    redirect: 'manual',
  });
  return route.fulfill({
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: Buffer.from(await response.arrayBuffer()),
  });
}
