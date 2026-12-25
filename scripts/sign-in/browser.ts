import type { Browser, Page } from 'playwright';
import type { BuiltServer } from '../built-worker.ts';

/**
 * A browser that finds the built Worker at `origin`, its real and secure address,
 * so that cookies and passkeys behave as they do for an owner. Nothing reaches the network.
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
    const request = route.request();
    const url = new URL(request.url());
    addresses.push(url.href);
    if (url.origin !== origin) return route.abort();
    const body = request.postData();
    // A page left open may still ask after its test has closed the server.
    const response = await server
      .fetch(url.pathname + url.search, {
        method: request.method(),
        headers: await request.allHeaders(),
        ...(body !== null && { body }),
        // The browser is to follow it, or not.
        redirect: 'manual',
      })
      .catch(() => null);
    if (!response) return route.abort();
    return route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    });
  });
  return { page, addresses, problems };
}

/** A device that holds passkeys and always recognises its owner. */
export async function addVirtualAuthenticator(page: Page) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('WebAuthn.enable');
  await devtools.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}
