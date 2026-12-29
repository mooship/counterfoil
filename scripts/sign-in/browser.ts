import type { Browser } from 'playwright';
import { onTestFinished } from 'vitest';
import type { BuiltServer } from '../built-worker.ts';
import { answerFromWorker } from './secure-origin.ts';

/**
 * A browser that finds the built Worker at `origin`, its real and secure address,
 * so that cookies and passkeys behave as they do for an owner. Nothing reaches the network.
 * It is left when the test ends, so start the server first: what starts last ends first.
 */
export async function openPage(browser: Browser, server: BuiltServer, origin: string) {
  // A worker's own requests would not come by way of the interception below, and would fail.
  // The installed app has tests of its own, at a real address.
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  const addresses: string[] = [];
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    addresses.push(url.href);
    if (url.origin !== origin) return route.abort();
    return answerFromWorker(route, server);
  });
  /** A server that closed on a request would fail the run, though every test had passed. */
  const leave = async () => {
    if (page.isClosed()) return;
    // An empty page asks for nothing more.
    await page.goto('about:blank');
    await page.unrouteAll({ behavior: 'wait' });
    await page.context().close();
  };
  onTestFinished(leave);
  return { page, addresses, problems, leave };
}
