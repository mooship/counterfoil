import { createHash } from 'node:crypto';
import { globSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import type { BuildOutputWorker } from '@cloudflare/build-output-utils';
import { type Browser, chromium, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { securityHeaders } from '#api/security-headers.ts';
import { type BuiltServer, buildForProduction, serve } from './built-worker.ts';
import { scriptsIn, siteProblems } from './deploy/check-site.ts';
import { fillIn, type WorkerConfig } from './deploy/output.ts';
import { environment, secrets } from './deploy/rehearsal.ts';
import type { Settings } from './deploy/settings.ts';
import { addVirtualAuthenticator, openPage } from './sign-in/browser.ts';

const vars = {
  INSTANCE_NAME: 'Stubs',
  PUBLIC_ORIGIN: 'https://stubs.example',
  CONTACT_URL: 'https://stubs.example/contact',
  WEB_ANALYTICS: 'off',
  SETUP_TOKEN: 'an+invented+setup+token+for+the+tests+00001=',
};

let worker: BuildOutputWorker;
let files: Map<string, string>;
let server: BuiltServer;

beforeAll(async () => {
  worker = await buildForProduction();
  const client = worker.assetsDir ?? '';
  files = new Map(
    globSync(`${client}/**/*.*`).map((file) => [
      relative(client, file),
      readFileSync(file, 'utf8'),
    ]),
  );
  server = await serve(worker, vars);
}, 30_000);

afterAll(() => server.close());

test('no address or header gets into the logs, and the Worker has no address but its own', () => {
  expect(worker.config).toMatchObject({
    workersDev: false,
    previewUrls: false,
    observability: {
      redactQueryString: true,
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
      traces: { enabled: false },
    },
  });
});

test('nothing is meant to use a real account while it runs locally', () => {
  expect(JSON.stringify(worker.config)).not.toContain('"remote"');
});

test('MCP requests are limited to 300 a minute', () => {
  expect(worker.config.env?.['MCP_LIMITER']).toMatchObject({ simple: { limit: 300, period: 60 } });
});

test('no source map is built, which a deployment would upload', () => {
  expect(globSync('.cloudflare/output/**/*.js')).not.toEqual([]);
  expect(globSync('.cloudflare/output/**/*.map')).toEqual([]);
});

test('leaves the design gallery out', () => {
  const everything = [...files.values()].join('\n');

  expect(everything).toContain('Counterfoil');
  expect(everything).not.toContain('Mark as watched');
  expect(everything).not.toContain('/design');
  expect(everything).not.toContain('Georgia');
});

test('drawing the library does not bring the schema library with it', () => {
  const chunk = [...files].find(([name]) => /^assets\/stubs-.*\.js$/.test(name))?.[1] ?? '';

  expect(chunk).toContain('torn');
  expect(chunk).not.toContain('ZodLiteral');
});

test('preloads the Latin font and no other', () => {
  const html = files.get('index.html') ?? '';
  const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)].map(([link]) => link);

  expect(preloads).toHaveLength(1);
  const font = /href="\/([^"]+)"/.exec(preloads[0] ?? '')?.[1] ?? '';
  expect(font).toMatch(/archivo-latin-standard-normal.*\.woff2$/);
  expect(files.has(font)).toBe(true);
});

test('loads fonts from this site only', () => {
  const css = [...files].filter(([name]) => name.endsWith('.css')).map(([, source]) => source);

  expect(css.join('')).toContain('Archivo Variable');
  expect(css.join('')).not.toMatch(/url\(["']?(https?:)?\/\//);
});

test.for(['/api', '/api/missing', '/api/passkeys'])(
  '%s is private, and does not say whether it exists',
  async (path) => {
    const response = await server.fetch(path);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'not_signed_in' } });
  },
);

test.for([
  '/api/auth/missing',
  '/mcp/x',
  '/authorize/x',
  '/token/x',
  '/register/x',
  '/.well-known/missing',
])('%s is answered by the Worker, even for a browser opening a page', async (path) => {
  const response = await server.fetch(path, {
    headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate' },
  });

  expect(response.status).toBe(404);
  expect(response.headers.get('Content-Type')).toBe('application/json');
  expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
});

test('discovery says where to connect, and that apps may publish their own details', async () => {
  const resource = await server.fetch('/.well-known/oauth-protected-resource/mcp');
  expect(await resource.json()).toMatchObject({ resource: 'https://stubs.example/mcp' });

  const metadata = await server.fetch('/.well-known/oauth-authorization-server');
  expect(await metadata.json()).toMatchObject({
    issuer: vars.PUBLIC_ORIGIN,
    // False if cloudflare.config.ts loses the flag that keeps such requests on the public internet.
    client_id_metadata_document_supported: true,
  });
});

test.for(['/mcp', '/token', '/register'])('%s never answers with a page', async (path) => {
  const response = await server.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });

  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(await response.text()).not.toContain('<');
});

test('the consent page is the app, with a policy of its own', async () => {
  const response = await server.fetch('/authorize?client_id=example', {
    headers: { 'Sec-Fetch-Mode': 'navigate' },
  });
  const html = await response.text();

  expect(html).toContain(
    '<script type="application/json" id="consent">{"kind":"signed_out","instanceName":"Stubs"}',
  );
  expect(html).toContain('<div id="root">');
  expect(response.headers.get('Content-Security-Policy')).toBe(
    securityHeaders['Content-Security-Policy'],
  );
  expect(response.headers.get('Referrer-Policy')).toBe('same-origin');
  expect(response.headers.get('Cache-Control')).toBe('no-store, no-transform');
});

test.for(['/', '/titles/example'])('%s is answered with the app', async (path) => {
  const response = await server.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });

  expect(response.status).toBe(200);
  expect(await response.text()).toContain('<div id="root">');
});

test.for(['/', '/titles/example', '/healthz', '/api/missing'])(
  '%s has every security header',
  async (path) => {
    const { headers } = await server.fetch(path);

    expect(Object.fromEntries(headers)).toMatchObject(
      Object.fromEntries(
        Object.entries(securityHeaders).map(([name, value]) => [name.toLowerCase(), value]),
      ),
    );
  },
);

test.for(['/robots.txt', '/llms.txt'])('%s is a file of its own, not the app', async (path) => {
  const response = await server.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });

  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toMatch(/^text\/plain/);
  const text = await response.text();
  expect(text).not.toContain('<');
  // Nothing of the instance or its owner.
  expect(text).not.toContain(vars.INSTANCE_NAME);
});

test('robots may read the sign-in page', () => {
  expect(files.get('robots.txt')).toMatch(/^User-agent: \*$/m);
  expect(files.get('robots.txt')).not.toMatch(/^Disallow: \/$/m);
});

test('llms.txt says what this is, and where its source is', () => {
  const text = files.get('llms.txt') ?? '';

  expect(text).toMatch(/^# Counterfoil\n\n> /);
  expect(text).toContain('https://github.com/mooship/counterfoil');
});

test('the page describes itself, and sets the theme before it paints', () => {
  const html = files.get('index.html') ?? '';

  expect(html).toMatch(/<meta name="description" content="[^"]+"/);
  // A plain script in the head, which the browser waits for, and none written into the page.
  expect(html).toMatch(/<script\s+src="\/theme\.js"><\/script>/);
  expect(html.indexOf('/theme.js')).toBeLessThan(html.indexOf('rel="stylesheet"'));
  expect([...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>/g)]).toEqual([]);
});

test('the health check says nothing but its status', async () => {
  const response = await server.fetch('/healthz');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('the Worker logs what it did and nothing about the request', async () => {
  server.clearLogs();

  await server.fetch('/api/private-path?q=private-search', {
    method: 'POST',
    headers: { Authorization: 'Bearer private-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ reaction: 'private-reaction' }),
  });

  await expect.poll(() => JSON.stringify(server.getLogs())).toContain('unmatched');
  expect(JSON.stringify(server.getLogs())).not.toContain('private');
});

test('an invalid configuration refuses every request to the Worker without revealing a value', async () => {
  const misconfigured = await serve(worker, {
    ...vars,
    PUBLIC_ORIGIN: 'private-value',
  });

  for (const path of ['/healthz', '/api/missing', '/mcp']) {
    const response = await misconfigured.fetch(path);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/private-value|PUBLIC_ORIGIN/);
  }
  await expect.poll(() => JSON.stringify(misconfigured.getLogs())).toContain('PUBLIC_ORIGIN');
  expect(JSON.stringify(misconfigured.getLogs())).not.toContain('private-value');
  await misconfigured.close();
});

test('the setup page is never stored, or changed on its way', async () => {
  const { headers } = await server.fetch('/setup');

  expect(headers.get('Cache-Control')).toBe('no-store, no-transform');
});

test('sign-in attempts are limited', async () => {
  const limit = 20;
  const attempt = async () => {
    const response = await server.fetch('/api/auth/missing', {
      method: 'POST',
      headers: { Origin: vars.PUBLIC_ORIGIN },
    });
    return response.status;
  };

  const statuses = [];
  // One more than two minutes allow, in case a new minute starts on the way.
  while (statuses.length <= 2 * limit) statuses.push(await attempt());

  // The tests above may have used up a few.
  expect(statuses.slice(0, limit / 2)).toEqual(Array(limit / 2).fill(404));
  expect(statuses).toContain(429);
});

describe('the checks after a release, on the app with the settings that a release gives it', () => {
  const origin = secrets.PUBLIC_ORIGIN;
  let released: BuildOutputWorker;
  let live: BuiltServer;
  const look = (at: BuiltServer, scripts: readonly string[] = []) =>
    siteProblems(
      (url, init) =>
        at.fetch(url.slice(origin.length), init as object) as unknown as Promise<Response>,
      origin,
      scripts,
    );

  beforeAll(async () => {
    const config = fillIn(worker.config as unknown as WorkerConfig, environment as Settings);
    released = { ...worker, config: config as unknown as BuildOutputWorker['config'] };
    live = await serve(released, { SETUP_TOKEN: secrets.SETUP_TOKEN });
  }, 30_000);
  afterAll(() => live.close());

  test('pass, and only for the version that was built', async () => {
    const scripts = scriptsIn(files.get('index.html') ?? '');
    expect(scripts.join()).toContain('/assets/');

    expect(await look(live, scripts)).toEqual([]);
    expect(await look(live, ['/assets/index-2.js'])).toEqual(['/ is still another version']);
  });

  test('find an app that has lost its setup token', async () => {
    const without = await serve(released, {});
    onTestFinished(() => without.close());
    expect(await look(without)).toContain('/healthz answers 503 and not 200');
  });

  test('find a page that has lost its content policy', async () => {
    const problems = await siteProblems(
      async (url, init) => {
        const answer = await live.fetch(url.slice(origin.length), init as object);
        const headers = new Headers([...answer.headers]);
        if (url === `${origin}/`) headers.delete('Content-Security-Policy');
        return new Response(await answer.text(), { status: answer.status, headers });
      },
      origin,
      [],
    );
    expect(problems).toEqual(['/ lacks Content-Security-Policy']);
  });

  test('find a site that answers with something else, or not at all', async () => {
    const wrong = await siteProblems(async () => new Response('Welcome'), origin, []);
    expect(wrong).toContain('/mcp answers 200 and not 401');
    expect(wrong).toContain('/ is not the app');
    expect(wrong.join()).not.toContain(origin);

    const silent = await siteProblems(() => Promise.reject(new Error(origin)), origin, []);
    expect(silent).toHaveLength(6);
    expect(silent[0]).toBe('/healthz does not answer');
  });

  test('see a database that does not work, and tell a stranger nothing about it', async () => {
    await live.database.prepare('ALTER TABLE sessions RENAME TO elsewhere').run();
    expect(await look(live)).toEqual(['/api/passkeys answers 500 and not 401']);
    await live.database.prepare('ALTER TABLE elsewhere RENAME TO sessions').run();
    expect(await look(live)).toEqual([]);
  });
});

describe('in a browser', () => {
  let signInServer: BuiltServer;
  let browser: Browser;

  beforeAll(async () => {
    signInServer = await serve(worker, vars);
    browser = await chromium.launch();
  }, 30_000);

  afterAll(async () => {
    await browser.close();
    await signInServer.close();
  });

  async function fillInSetup(page: Page, name: string) {
    await page.goto(`${vars.PUBLIC_ORIGIN}/setup`);
    await page.getByLabel('Setup token').fill(vars.SETUP_TOKEN);
    await page.getByLabel('Name for this passkey').fill(name);
    await page.getByRole('button', { name: 'Add passkey' }).click();
  }

  test('the owner adds the first passkey, signs in, stays signed in and signs out', async () => {
    const { page, addresses, problems } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);
    await addVirtualAuthenticator(page);

    await fillInSetup(page, 'Test phone');
    await page.getByRole('heading', { name: 'Your passkey is ready' }).waitFor();
    await page.getByRole('link', { name: 'Go to sign in' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sign out' }).waitFor();

    expect(await page.context().cookies()).toEqual([
      expect.objectContaining({
        name: '__Host-session',
        domain: 'stubs.example',
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      }),
    ]);

    await page.reload();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByRole('button', { name: 'Sign in' }).waitFor();

    expect(await page.context().cookies()).toEqual([]);
    expect(addresses.join(' ')).not.toContain(vars.SETUP_TOKEN);
    await expect.poll(() => JSON.stringify(signInServer.getLogs())).toContain('/api/sign-out');
    expect(JSON.stringify(signInServer.getLogs())).not.toMatch(
      /invented\+setup\+token|stubs\.example/,
    );
    // Asking whether anyone is signed in is answered with 401, which Chromium reports as an error.
    expect(problems.filter((problem) => !problem.includes('401'))).toEqual([]);
  }, 30_000);

  // Only /setup itself is told not to be stored or changed, so nothing else may show the form.
  test.for(['/setup/', '/SETUP', '/Setup'])('%s is not the setup page', async (path) => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);

    await page.goto(`${vars.PUBLIC_ORIGIN}${path}`);

    await page.getByRole('button', { name: 'Sign in' }).waitFor();
    expect(await page.getByLabel('Setup token').count()).toBe(0);
  });

  test('setup is closed to the next browser, even with the token', async () => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);

    await fillInSetup(page, 'Another phone');

    await page.getByText('Setup is closed, or the token is not right.').waitFor();
  });

  test('the owner lets an app in from the page, and the app then reaches the library', async () => {
    const appServer = await serve(worker, vars);
    onTestFinished(() => appServer.close());
    const callback = 'http://127.0.0.1:3118/callback';
    const verifier = 'an-invented-verifier-that-is-long-enough-for-the-rule';
    const registered = await appServer.fetch('/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Example <b>assistant</b>',
        redirect_uris: [callback],
        token_endpoint_auth_method: 'none',
      }),
    });
    const { client_id } = (await registered.json()) as { client_id: string };
    const query = new URLSearchParams({
      response_type: 'code',
      client_id,
      redirect_uri: callback,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      scope: 'library:read library:write',
      state: 'invented-state',
    });
    const { page, problems } = await openPage(browser, appServer, vars.PUBLIC_ORIGIN);
    await addVirtualAuthenticator(page);
    await fillInSetup(page, 'Test phone');
    await page.getByRole('heading', { name: 'Your passkey is ready' }).waitFor();

    await page.goto(`${vars.PUBLIC_ORIGIN}/authorize?${query}`);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('Example assistant').waitFor();
    // The library writes about an address like this one, and must not get to the log.
    await page.goto(
      `${vars.PUBLIC_ORIGIN}/authorize?client_id=https://invented@app.example/client.json`,
    );
    await page.getByRole('heading', { name: 'The app was not connected' }).waitFor();
    await expect.poll(() => JSON.stringify(appServer.getLogs())).toContain('unexpectedLog');
    await page.goto(`${vars.PUBLIC_ORIGIN}/authorize?${query}`);
    await page.getByText('Read only').click();
    const returned = page.waitForRequest((request) => request.url().startsWith(callback));
    await page.getByRole('button', { name: 'Connect with passkey' }).click();

    const answer = new URL((await returned).url()).searchParams;
    expect(answer.get('state')).toBe('invented-state');
    const exchanged = await appServer.fetch('/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id,
        code: answer.get('code') ?? '',
        redirect_uri: callback,
        code_verifier: verifier,
      }),
    });
    const { access_token } = (await exchanged.json()) as { access_token: string };
    const reached = await appServer.fetch('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${access_token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'search_library', arguments: { text: 'invented words' } },
      }),
    });
    expect(await reached.text()).toContain('Nothing in the library fits.');
    // Nothing listens at the app's address here.
    expect(problems.filter((problem) => !problem.includes('Failed to load'))).toEqual([]);
    expect(JSON.stringify(appServer.getLogs())).not.toMatch(
      new RegExp(`invented|assistant|${client_id}|${answer.get('code')}|${access_token}`),
    );
  }, 30_000);
});
