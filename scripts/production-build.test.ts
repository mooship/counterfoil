import { createHash } from 'node:crypto';
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { BuildOutputWorker } from '@cloudflare/build-output-utils';
import axe from 'axe-core';
import { type Browser, chromium, type Page, type Request } from 'playwright';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { securityHeaders } from '#api/security-headers.ts';
import { createUseCases } from '#application/in-memory/use-cases.ts';
import { libraryExportSchema } from '#domain/library-export.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { type BuiltServer, build, buildForProduction, serve } from './built-worker.ts';
import { scriptsIn, siteProblems } from './deploy/check-site.ts';
import { fillIn, type WorkerConfig } from './deploy/output.ts';
import { environment, secrets } from './deploy/rehearsal.ts';
import type { Settings } from './deploy/settings.ts';
import { testTheInstalledApp } from './pwa/installed.ts';
import { addVirtualAuthenticator, openPage } from './sign-in/browser.ts';
import { createD1Storage } from './storage/storage-under-test.ts';

const vars = {
  INSTANCE_NAME: 'Stubs',
  PUBLIC_ORIGIN: 'https://stubs.example',
  CONTACT_URL: 'https://stubs.example/contact',
  WEB_ANALYTICS: 'off',
  SETUP_TOKEN: 'an+invented+setup+token+for+the+tests+00001=',
};

/**
 * The most JavaScript, in gzip, that a browser may fetch before the signed-in library is shown
 * and can be used. What other screens fetch afterwards, when it is idle, does not count.
 */
const INITIAL_JAVASCRIPT_BYTES = 150_000;

/**
 * Follows the scripts and sheets that are in flight, which is where all that the app fetches
 * for a screen is seen. Playwright's own `networkidle` never comes here, as the check of the
 * session leaves its answer's body unread.
 */
function watchFetches(page: Page) {
  const inFlight = new Set<Request>();
  page.on('request', (request) => {
    if (['script', 'stylesheet'].includes(request.resourceType())) inFlight.add(request);
  });
  page.on('requestfinished', (request) => inFlight.delete(request));
  page.on('requestfailed', (request) => inFlight.delete(request));
  /** Done once nothing is in flight, and the page has had turns in which to ask for more. */
  return async () => {
    do {
      await expect.poll(() => inFlight.size).toBe(0);
      // A message, as the faked clock holds back timers and idle callbacks but not these.
      for (let turn = 0; turn < 2; turn += 1) {
        await page.evaluate(
          () =>
            new Promise((resolve) => {
              const { port1, port2 } = new MessageChannel();
              port1.addEventListener('message', resolve, { once: true });
              port1.start();
              port2.postMessage(null);
            }),
        );
      }
    } while (inFlight.size > 0);
  };
}

let worker: BuildOutputWorker;
let files: Map<string, string>;
let folder: string;
let server: BuiltServer;
let analyticsWorker: BuildOutputWorker;

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'counterfoil-production-'));
  analyticsWorker = await buildForProduction(join(folder, 'analytics'), 'on');
}, 30_000);

// On its own, because one build can take most of a slow machine's time for a step.
beforeAll(async () => {
  // Last, so that what is left behind is a build as it is by default.
  worker = await buildForProduction(join(folder, 'plain'), undefined);
  const client = worker.assetsDir ?? '';
  files = new Map(
    globSync('**/*.*', { cwd: client }).map((file) => [
      file,
      readFileSync(join(client, file), 'utf8'),
    ]),
  );
  server = await serve(worker, vars);
}, 30_000);

afterAll(async () => {
  await server.close();
  rmSync(folder, { recursive: true });
});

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
  // Named, as a pattern passes over folders that begin with a dot.
  const built = (ending: string) =>
    globSync(`*/.cloudflare/output/**/*.${ending}`, { cwd: folder });
  expect(built('js')).not.toEqual([]);
  expect(built('map')).toEqual([]);
});

test('leaves the design gallery out', () => {
  const everything = [...files.values()].join('\n');

  expect(everything).toContain('Counterfoil');
  expect(everything).not.toContain('Mark as watched');
  expect(everything).not.toContain('/design');
  expect(everything).not.toContain('Georgia');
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

test.for(['/', '/titles/example', '/health', '/healthz', '/api/missing'])(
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

test('the privacy page has its words and the look of the app', async () => {
  const response = await server.fetch('/privacy', { headers: { 'Sec-Fetch-Mode': 'navigate' } });
  const html = await response.text();

  expect(html).toContain('Stubs is one person’s private record');
  const sheets = [...html.matchAll(/rel="stylesheet"[^>]*href="\/([^"]+)"/g)].map(([, at]) => at);
  expect(sheets.map((name = '') => files.get(name) ?? '').join('')).toContain('[data-privacy]');
});

test('the address with a slash at its end leads to the privacy page', async () => {
  const response = await server.fetch('/privacy/', {
    headers: { 'Sec-Fetch-Mode': 'navigate' },
    redirect: 'manual',
  });

  expect(response.status).toBe(301);
  expect(response.headers.get('Location')).toBe('/privacy');
});

test('a build with other headers makes another worker, so that devices take the headers', () => {
  const versionOf = ({ assetsDir }: BuildOutputWorker) =>
    /const VERSION = '(\w+)'/.exec(readFileSync(join(assetsDir ?? '', 'sw.js'), 'utf8'))?.[1];

  expect(versionOf(analyticsWorker)).not.toBe(versionOf(worker));
});

test.for(['/', '/privacy', '/setup', '/authorize?client_id=example'])(
  'the page at %s names the icon, the one for browsers that cannot draw SVG first',
  async (path) => {
    const response = await server.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });

    const icons = [...(await response.text()).matchAll(/<link\b[^>]*rel="icon"[^>]*>/g)].map(
      ([link]) => /href="([^"]+)"/.exec(link)?.[1],
    );

    expect(icons).toEqual(['/favicon.ico', '/icon.svg']);
    expect(response.headers.get('Content-Security-Policy')).toContain("img-src 'self'");
  },
);

test('a browser that asks for /favicon.ico unprompted is given an icon', async () => {
  const response = await server.fetch('/favicon.ico');

  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toMatch(/^image\//);
});

test.for(['yes', ''])('a build refuses "%s" for WEB_ANALYTICS', (word) => {
  expect(() => build(word, 'pipe')).toThrow('WEB_ANALYTICS must be');
});

// Or closing can wait for ever, depending on how much of it had arrived.
test('a server that closes gives up an answer that nobody read', async () => {
  const closing = await serve(worker, vars);
  await (await closing.fetch('/privacy')).text();
  const unread = await closing.fetch('/privacy');
  expect(unread.bodyUsed).toBe(false);

  await closing.close();

  expect(unread.bodyUsed).toBe(true);
});

test('a server closes though an answer that nobody read has failed', async () => {
  const closing = await serve(worker, vars);
  const leaving = new AbortController();
  const failed = await closing.fetch('/privacy', { signal: leaving.signal });
  leaving.abort();
  expect(failed.bodyUsed).toBe(false);

  await closing.close();

  await expect(closing.fetch('/privacy')).rejects.toThrow('disposed');
});

describe.for([
  ['off', securityHeaders['Content-Security-Policy']],
  [
    'on',
    securityHeaders['Content-Security-Policy'].replace(
      "script-src 'self'",
      "script-src 'self' https://static.cloudflareinsights.com",
    ),
  ],
] as const)('built and run with analytics %s', ([setting, screenPolicy]) => {
  let built: BuiltServer;

  beforeAll(async () => {
    const made = setting === 'on' ? analyticsWorker : worker;
    built = await serve(made, { ...vars, WEB_ANALYTICS: setting });
  }, 30_000);

  afterAll(() => built.close());

  const ask = (path: string) => built.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });
  // Two policies would arrive joined by a comma, and both would hold.
  const policyOf = async (path: string) => (await ask(path)).headers.get('Content-Security-Policy');

  test.for(['/', '/up-next', '/add', '/settings', '/titles/example', '/elsewhere', '/privacy'])(
    '%s has the one policy that the setting asks for',
    async (path) => {
      expect(await policyOf(path)).toBe(screenPolicy);
    },
  );

  test.for(['/authorize?client_id=example', '/setup', '/api/missing', '/mcp'])(
    '%s keeps the strict policy',
    async (path) => {
      expect(await policyOf(path)).toBe(securityHeaders['Content-Security-Policy']);
    },
  );

  test.for(['/', '/titles/example', '/elsewhere', '/privacy'])(
    'Cloudflare may add its script to %s only if the policy lets it run',
    async (path) => {
      const mayNotChange = setting === 'off' ? ', no-transform' : '';
      expect((await ask(path)).headers.get('Cache-Control')).toBe(
        `public, max-age=0, must-revalidate${mayNotChange}`,
      );
    },
  );

  // Told not to change them, Cloudflare would send them without compression.
  test('scripts and styles may be compressed on their way', async () => {
    const names = [
      ...(await (await ask('/')).text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
    ];
    expect(names.length).toBeGreaterThan(1);
    for (const [, name = ''] of names) {
      expect((await built.fetch(name)).headers.get('Cache-Control')).toBe(
        'public, max-age=0, must-revalidate',
      );
    }
  });

  test('the setup page is never stored, or changed on its way', async () => {
    expect((await ask('/setup')).headers.get('Cache-Control')).toBe('no-store, no-transform');
  });

  test('the privacy page says what the screens are allowed', async () => {
    const response = await ask('/privacy');

    expect(await response.text()).toContain(`Cloudflare Web Analytics is ${setting}.`);
    expect(response.headers.get('Content-Security-Policy')).toBe(await policyOf('/'));
  });
});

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

// As a browser asks for a page, which is what would be answered if the Worker did not run first.
test.for(['GET', 'HEAD'])(
  '%s /health is answered by the Worker, not with the app',
  async (method) => {
    server.clearLogs();

    const response = await server.fetch('/health', {
      method,
      headers: { 'Sec-Fetch-Mode': 'navigate' },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(await response.text()).toBe(method === 'HEAD' ? '' : '{"status":"ok"}');
    // A later request has its line, by which time one for this would be here too.
    await server.fetch('/api/missing');
    await expect.poll(() => JSON.stringify(server.getLogs())).toContain('unmatched');
    expect(JSON.stringify(server.getLogs())).not.toContain('/health');
  },
);

test('the health check takes no other method', async () => {
  const response = await server.fetch('/health', { method: 'POST' });

  expect(response.status).toBe(404);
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

  for (const path of ['/health', '/healthz', '/api/missing', '/mcp']) {
    const response = await misconfigured.fetch(path);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/private-value|PUBLIC_ORIGIN/);
  }
  await expect.poll(() => JSON.stringify(misconfigured.getLogs())).toContain('PUBLIC_ORIGIN');
  expect(JSON.stringify(misconfigured.getLogs())).not.toContain('private-value');
  await misconfigured.close();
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
  const look = (at: BuiltServer, scripts: readonly string[] = [], webAnalytics?: boolean) =>
    siteProblems(
      (url, init) =>
        at.fetch(url.slice(origin.length), init as object) as unknown as Promise<Response>,
      origin,
      scripts,
      webAnalytics,
    );

  beforeAll(async () => {
    // A release always tells the build about analytics, which the other build was not told.
    const settings = { ...environment, WEB_ANALYTICS: 'on' } as Settings;
    const config = fillIn(analyticsWorker.config as unknown as WorkerConfig, settings);
    released = { ...analyticsWorker, config: config as unknown as BuildOutputWorker['config'] };
    live = await serve(released, { SETUP_TOKEN: secrets.SETUP_TOKEN });
  }, 30_000);
  afterAll(() => live.close());

  test('pass, and only for the version that was built', async () => {
    const scripts = scriptsIn(files.get('index.html') ?? '');
    expect(scripts.join()).toContain('/assets/');

    expect(await look(live, scripts)).toEqual([]);
    expect(await look(live, ['/assets/index-2.js'])).toEqual(['/ is still another version']);
  });

  test('know the policy of the pages with analytics on and off, if they are told which', async () => {
    const lacking = ['/ lacks Content-Security-Policy'];
    expect(await look(live, [], true)).toEqual([]);
    expect(await look(live, [], false)).toEqual(lacking);
    expect(await look(server, [], false)).toEqual([]);
    expect(await look(server, [], true)).toEqual(lacking);
    // As after going back, when either could be right.
    expect(await look(live)).toEqual([]);
    expect(await look(server)).toEqual([]);
  });

  test.for([
    ['/', "script-src 'self' https://elsewhere.example"],
    ['/mcp', "script-src 'self' https://static.cloudflareinsights.com"],
  ] as const)('find a policy at %s that allows %s', async ([path, allowed]) => {
    const strict = securityHeaders['Content-Security-Policy'];
    const problems = await siteProblems(
      async (url, init) => {
        const answer = await live.fetch(url.slice(origin.length), init as object);
        const headers = new Headers([...answer.headers]);
        if (url === `${origin}${path}`) {
          headers.set('Content-Security-Policy', strict.replace("script-src 'self'", allowed));
        }
        return new Response(await answer.text(), { status: answer.status, headers });
      },
      origin,
      [],
    );
    expect(problems).toEqual([`${path} lacks Content-Security-Policy`]);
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
    const database = await live.database();
    await database.prepare('ALTER TABLE sessions RENAME TO elsewhere').run();
    expect(await look(live)).toEqual(['/api/passkeys answers 500 and not 401']);
    await database.prepare('ALTER TABLE elsewhere RENAME TO sessions').run();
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

  test('the signed-in library needs no more JavaScript than its budget', async () => {
    const budgetServer = await serve(worker, vars);
    onTestFinished(() => budgetServer.close());
    const { page, addresses } = await openPage(browser, budgetServer, vars.PUBLIC_ORIGIN);
    await addVirtualAuthenticator(page);
    await fillInSetup(page, 'Test phone');
    await page.getByRole('heading', { name: 'Your passkey is ready' }).waitFor();
    await page.getByRole('link', { name: 'Go to sign in' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    const library = page.getByRole('heading', { name: 'Your library is empty' });
    await library.waitFor();
    const before = addresses.length;

    // So that time can be made to pass, without waiting for it.
    await page.clock.install();
    const fetched = watchFetches(page);
    await page.reload();
    await library.waitFor();
    await page.clock.fastForward(60_000);
    await fetched();

    const scripts = [...new Set(addresses.slice(before))]
      .map((address) => new URL(address).pathname.slice(1))
      .filter((path) => path.endsWith('.js'));
    const bytes = scripts.reduce((sum, path) => sum + gzipSync(files.get(path) ?? '').length, 0);
    // All of them were measured, and the app was among them.
    expect(scripts.filter((path) => !files.has(path))).toEqual([]);
    expect(scripts.some((path) => /^assets\/index-.*\.js$/.test(path))).toBe(true);
    // And the worker's code, which comes last and must not slip out of what is counted.
    expect(scripts.some((path) => /^assets\/register-.*\.js$/.test(path))).toBe(true);
    expect(bytes, scripts.join(' ')).toBeLessThanOrEqual(INITIAL_JAVASCRIPT_BYTES);
    // Drawing the library does not bring the schema library with it, in whichever file it were.
    const code = scripts.map((path) => files.get(path)).join('');
    expect(code).toContain('torn');
    expect(code).not.toContain('ZodLiteral');
    // theme.js, the entry, the app, what the consent page shares with it, and the worker's code.
    // Many more means that files were split apart again, as by a top-level await in main.tsx,
    // and each is then compressed alone. One more or fewer is worth knowing the reason of.
    expect(scripts, scripts.join(' ')).toHaveLength(5);
    // Nothing was touched, so no other tab's screen has been fetched, however long it has been.
    expect(
      scripts.filter((path) =>
        /^assets\/(up-next|add|settings|log-sheet)-[\w-]{8}\.js$/.test(path),
      ),
    ).toEqual([]);
  }, 30_000);

  const failed = { status: 0 };
  // As after a deployment has taken the file away, where the app's page is given instead.
  const replaced = { status: 200, contentType: 'text/html', body: '<p>' };
  const library = { path: '/', file: 'signed-in-app', reloaded: 'Sign in' };
  const consent = {
    path: '/authorize?client_id=example',
    file: 'consent-page',
    reloaded: 'Connect an app to',
  };
  test.for([
    { name: 'the library, when the network fails', ...library, answer: failed },
    { name: 'the library, when another build has its place', ...library, answer: replaced },
    { name: 'the consent page', ...consent, answer: failed },
  ])(
    'a page that cannot be fetched says so and can be loaded again: $name',
    async ({ path, file, answer, reloaded }) => {
      const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);
      const address = `**/assets/${file}-*.js`;
      await page.route(address, (route) =>
        answer.status === 0 ? route.abort() : route.fulfill(answer),
      );
      await page.goto(`${vars.PUBLIC_ORIGIN}${path}`);
      await page.getByRole('heading', { name: 'This did not load' }).waitFor();

      await page.unroute(address);
      await page.getByRole('button', { name: 'Reload the page' }).click();

      await page.getByText(reloaded).first().waitFor();
    },
  );

  test('the owner logs, corrects and undoes by hand, and a lost answer logs nothing twice', async () => {
    const logServer = await serve(worker, vars);
    onTestFinished(() => logServer.close());
    const { page } = await openPage(browser, logServer, vars.PUBLIC_ORIGIN);
    // The catalogues are other people's, and a test asks nothing of them.
    await page.route('**/api/catalogue/search', (route) =>
      route.fulfill({ json: { matches: [], failures: [] } }),
    );
    await addVirtualAuthenticator(page);
    await fillInSetup(page, 'Test phone');
    await page.getByRole('link', { name: 'Go to sign in' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    const form = page.getByRole('dialog');
    const said = page.getByRole('region', { name: 'Last change' });
    const viewings = page.getByRole('region', { name: 'Viewings' }).getByRole('listitem');
    // Never today, which a browser ahead of the instance's time zone may reach first.
    const save = async () => {
      await form.getByRole('button', { name: 'Log viewing' }).click();
      await form.waitFor({ state: 'hidden' });
    };
    async function addByHand(name: string, kind: 'Film' | 'Series') {
      await page.getByRole('link', { name: 'Add', exact: true }).click();
      await form.waitFor();
      await form.getByRole('textbox', { name: 'Title' }).fill(name);
      await form.getByRole('button', { name: `Add “${name}” by hand` }).click();
      await form.getByText(kind, { exact: true }).click();
      await form.getByText('Yesterday', { exact: true }).click();
    }

    /** From the list, which what was just saved on another tab is no part of. */
    async function openStub(name: string) {
      await page.getByRole('link', { name: 'Stubs' }).click();
      const headings = page.getByRole('heading', { level: 1 });
      await headings.filter({ hasText: 'Stubs' }).waitFor();
      // The list stands beside an open title too. While the browser changes one screen into the
      // next, a press that began before lands on the document, and opens nothing (#96).
      await headings.filter({ hasNotText: 'Stubs' }).waitFor({ state: 'hidden' });
      await page.getByRole('link', { name }).click();
      // The page that was left stays until the new one is ready, and a series has its own
      // button to edit a viewing, which would be pressed in its place.
      await page.getByRole('heading', { name, level: 1 }).waitFor();
    }

    await addByHand('The Paper Lighthouse', 'Film');
    await form.getByRole('radiogroup', { name: 'Rating' }).getByText('8').click();
    await save();
    await said.getByText('Logged a viewing of The Paper Lighthouse.').waitFor();

    await addByHand('Lantern Bay', 'Series');
    await save();
    await openStub('Lantern Bay');
    await viewings.getByText('Season 1').waitFor();

    await openStub('The Paper Lighthouse');
    await page.getByRole('button', { name: /Edit the viewing/ }).click();
    await form.getByRole('radiogroup', { name: 'Rating' }).getByText('3').click();
    await form.getByRole('button', { name: 'Save changes' }).click();
    await viewings.getByText('Rated 3 out of 10').waitFor();
    await said.getByRole('button', { name: 'Undo' }).click();
    await viewings.getByText('Rated 8 out of 10').waitFor();

    let isLost = false;
    await page.route('**/api/viewings', async (route) => {
      if (isLost) return route.fallback();
      isLost = true;
      // The server does it, and the answer never arrives.
      const request = route.request();
      await logServer.fetch('/api/viewings', {
        method: 'POST',
        headers: await request.allHeaders(),
        body: request.postData() ?? '',
      });
      return route.abort();
    });
    await page.getByRole('button', { name: 'Log a viewing' }).click();
    await form.getByText('Don’t remember').click();
    await form.getByRole('button', { name: 'Log viewing' }).click();
    await form.getByText('The server could not be reached.', { exact: false }).waitFor();
    await save();
    await viewings.nth(1).waitFor();
    expect(await viewings.count()).toBe(2);
  }, 30_000);

  /** An instance with nothing in it yet but the owner, who is signed in. */
  async function openAsOwner(server: BuiltServer) {
    const opened = await openPage(browser, server, vars.PUBLIC_ORIGIN);
    const { page } = opened;
    await addVirtualAuthenticator(page);
    await fillInSetup(page, 'Test phone');
    await page.getByRole('link', { name: 'Go to sign in' }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('link', { name: 'Settings' }).waitFor();
    return opened;
  }

  test('the owner takes a copy of the library away, and puts it into another instance', async () => {
    const exportServer = await serve(worker, vars);
    onTestFinished(() => exportServer.close());
    const { page, addresses, problems } = await openAsOwner(exportServer);
    const database = await exportServer.database();
    const { add, log } = createUseCases({
      ...createD1Storage(database),
      newId: createUuidV7({
        now: Date.now,
        randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
      }),
      now: () => new Date(),
      hash: sha256,
      configuredTimeZone: 'UTC',
    });
    const name = '=Invented “Lantern”';
    await add({ kind: 'film', name, year: 1998, isDifferent: true });
    const titleId = await database.prepare('SELECT id FROM titles').first<string>('id');
    // More than one part takes, in letters that take two bytes each.
    const reaction = 'é'.repeat(4_000);
    const days = Array.from({ length: 20 }, (_, index) => `1999-01-${index + 10}`);
    await log(days.map((watchedOn) => ({ titleId, watchedOn, datePrecision: 'day', reaction })));

    async function take(action: string, saving: string) {
      await page.getByRole('button', { name: action }).click();
      const save = page.getByRole('button', { name: saving });
      const saved = page.waitForEvent('download');
      await save.click();
      const download = await saved;
      const name = download.suggestedFilename();
      return { name, text: readFileSync(await download.path(), 'utf8') };
    }
    await page.goto(`${vars.PUBLIC_ORIGIN}/settings/export`);
    const library = await take('Export everything', 'Save library file');
    await page.reload();
    const viewings = await take('Export viewings', 'Save viewings file');

    expect(library.name).toMatch(/^counterfoil-library-\d{4}-\d\d-\d\d\.json$/);
    const copy = libraryExportSchema.parse(JSON.parse(library.text));
    expect(copy.titles.map((title) => title.name)).toEqual([name]);
    expect(copy.viewings).toMatchObject(days.map((watchedOn) => ({ watchedOn, reaction })));
    expect(addresses.filter((address) => address.endsWith('/part')).length).toBeGreaterThan(2);
    expect(viewings.name).toMatch(/^counterfoil-viewings-.*\.csv$/);
    expect(viewings.text).toMatch(/^\uFEFF"Title",/);
    expect(viewings.text).toContain(`\r\n"'${name}","film",1998,,"1999-01-10","day","yes",`);
    expect(addresses.join()).not.toMatch(/Invented|ticket/);
    expect(await page.evaluate('caches.keys()')).toEqual([]);
    expect(problems.filter((problem) => !problem.includes('401'))).toEqual([]);
    await expect
      .poll(() => JSON.stringify(exportServer.getLogs()))
      .toMatch(/"?\/api\/export\/part/);
    expect(JSON.stringify(exportServer.getLogs())).not.toMatch(/Invented|counterfoil-/);

    const importServer = await serve(worker, vars);
    onTestFinished(() => importServer.close());
    const other = await openAsOwner(importServer);
    // Listened for before the page is there, as the browser has to be told to.
    const choosing = other.page.waitForEvent('filechooser');
    await other.page.goto(`${vars.PUBLIC_ORIGIN}/settings/import`);
    await other.page.getByRole('button', { name: 'Choose file' }).click();
    const file = { name: library.name, mimeType: 'application/json' };
    await (await choosing).setFiles({ ...file, buffer: Buffer.from(library.text) });
    await other.page.getByRole('button', { name: 'Import library' }).click();
    await other.page.getByRole('link', { name: 'See your stubs' }).click();
    await other.page.getByRole('link', { name }).waitFor();

    const again = await importServer.database();
    const kept = 'SELECT id, stub_id, reaction, watched_on, created_at FROM viewings ORDER BY id';
    expect((await again.prepare(kept).all()).results).toEqual(
      (await database.prepare(kept).all()).results,
    );
    expect(other.addresses.join()).not.toMatch(/Invented/);
    expect(other.problems.filter((problem) => !problem.includes('401'))).toEqual([]);
    expect(JSON.stringify(importServer.getLogs())).not.toMatch(/Invented|counterfoil-/);
  }, 60_000);

  // Only /setup itself is told not to be stored or changed, so nothing else may show the form.
  test.for(['/setup/', '/SETUP', '/Setup'])('%s is not the setup page', async (path) => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);

    await page.goto(`${vars.PUBLIC_ORIGIN}${path}`);

    await page.getByRole('button', { name: 'Sign in' }).waitFor();
    expect(await page.getByLabel('Setup token').count()).toBe(0);
  });

  test.for(['light', 'dark'] as const)(
    'the privacy page is readable in the %s theme, also narrow and with large text',
    { timeout: 30_000 },
    async (colorScheme) => {
      const { page, problems } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width: 320, height: 640 });
      // As text, because these run in the page, and this file knows nothing of the DOM.
      const wide = () => page.evaluate<number>('document.documentElement.scrollWidth');

      await page.goto(`${vars.PUBLIC_ORIGIN}/privacy`);
      await page.getByRole('heading', { level: 1, name: 'Privacy' }).waitFor();
      expect(await wide()).toBeLessThanOrEqual(320);
      expect(await page.evaluate('getComputedStyle(document.body).fontFamily')).toContain(
        'Archivo',
      );
      await page.evaluate(axe.source);
      expect(
        await page.evaluate('axe.run().then((ran) => ran.violations.map((v) => v.id))'),
      ).toEqual([]);

      await page.evaluate("document.documentElement.style.fontSize = '200%'");
      expect(await wide()).toBeLessThanOrEqual(320);
      expect(problems).toEqual([]);
    },
  );

  test('with analytics on, only /setup itself ever asks for the setup token', async () => {
    const looser = await serve(analyticsWorker, { ...vars, WEB_ANALYTICS: 'on' });
    onTestFinished(() => looser.close());
    const { page } = await openPage(browser, looser, vars.PUBLIC_ORIGIN);
    const signIn = page.getByRole('button', { name: 'Sign in' });
    const token = page.getByLabel('Setup token');
    const open = async (path: string) => {
      const response = await page.goto(`${vars.PUBLIC_ORIGIN}${path}`);
      await signIn.waitFor();
      // Or there would be nothing to guard against.
      expect(response?.headers()['content-security-policy']).toContain('cloudflareinsights');
      expect(await token.count(), path).toBe(0);
    };

    for (const path of ['/setup/', '/setup/anything', '/SETUP', '/setup%20']) await open(path);
    await addVirtualAuthenticator(page);
    await fillInSetup(page, 'Test phone');
    await page.getByRole('link', { name: 'Go to sign in' }).click();
    await open('/settings');
    await signIn.click();
    const signOut = page.getByRole('button', { name: 'Sign out' });
    await signOut.waitFor();
    // As the router moves, without asking the server for a page or its policy. As text, because
    // this runs in the page, and this file knows nothing of the DOM.
    await page.evaluate(
      "history.pushState({}, '', '/setup'); dispatchEvent(new PopStateEvent('popstate'))",
    );
    // So that the router is known to have moved before the field is looked for.
    await signOut.waitFor({ state: 'hidden' });

    expect(new URL(page.url()).pathname).toBe('/setup');
    expect(await token.count()).toBe(0);
  }, 30_000);

  test('a chosen theme holds on the privacy page too', async () => {
    const { page, problems } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`${vars.PUBLIC_ORIGIN}/privacy`);
    const background = () => page.evaluate('getComputedStyle(document.body).backgroundColor');
    const light = await background();

    await page.evaluate("localStorage.setItem('theme', 'dark')");
    await page.reload();

    expect(await background()).not.toBe(light);
    expect(problems).toEqual([]);
  });

  test('the sign-in page links to the privacy page', async () => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);
    await page.goto(vars.PUBLIC_ORIGIN);

    await page.getByRole('link', { name: 'Privacy' }).click();

    await page.getByRole('heading', { level: 1, name: 'Privacy' }).waitFor();
  });

  test('setup is closed to the next browser, even with the token', async () => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);

    await fillInSetup(page, 'Another phone');

    await page.getByText('Setup is closed, or the token is not right.').waitFor();
  });

  test('the owner lets an app in, undoes what it did in Activity, and disconnects it', async () => {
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

    // The app writes, and the owner undoes that and then ends the connection.
    const DB = await appServer.database();
    const connected = await DB.prepare('SELECT id, client_name AS name FROM connected_apps').first<{
      id: string;
      name: string;
    }>();
    const { add } = createUseCases({
      ...createD1Storage(DB),
      newId: createUuidV7({
        now: Date.now,
        randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
      }),
      now: () => new Date(),
      hash: sha256,
      configuredTimeZone: 'UTC',
    });
    await add(
      { kind: 'film', name: 'Invented Lantern', year: 1998, isDifferent: true },
      { actor: 'assistant', clientId: connected?.id ?? '', clientName: connected?.name ?? '' },
    );
    await page.goto(`${vars.PUBLIC_ORIGIN}/settings/activity`);
    await page.getByText(/^The app .*Example assistant/).waitFor();
    await page.getByRole('button', { name: /^Undo this change to .*Invented Lantern/ }).click();
    await page.getByText('Undone', { exact: true }).waitFor();
    expect(await DB.prepare('SELECT count(*) AS left FROM titles').first('left')).toBe(0);
    await page.goto(`${vars.PUBLIC_ORIGIN}/settings/apps`);
    await page.getByRole('button', { name: /^Disconnect .*Example assistant/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
    await page.getByText(/is disconnected\.$/).waitFor();
    const refused = await appServer.fetch('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(refused.status).toBe(401);

    // Nothing listens at the app's address here.
    expect(problems.filter((problem) => !problem.includes('Failed to load'))).toEqual([]);
    expect(JSON.stringify(appServer.getLogs())).not.toMatch(
      new RegExp(`invented|assistant|${client_id}|${answer.get('code')}|${access_token}`),
    );
  }, 30_000);
});

testTheInstalledApp(() => worker, vars);
