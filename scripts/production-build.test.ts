import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { BuildOutputWorker } from '@cloudflare/build-output-utils';
import { type Browser, chromium, type Page, type Request } from 'playwright';
import { afterAll, beforeAll, describe, expect, onTestFinished, test } from 'vitest';
import { securityHeaders } from '#api/security-headers.ts';
import { licenceAddress } from '#domain/source.ts';
import configuration from '../cloudflare.config.ts';
import { type BuiltServer, build, buildForProduction, serve } from './built-worker.ts';
import { scriptsIn, siteProblems } from './deploy/check-site.ts';
import { fillIn, type WorkerConfig } from './deploy/output.ts';
import { environment, secrets } from './deploy/rehearsal.ts';
import type { Settings } from './deploy/settings.ts';
import { testTheInstalledApp } from './pwa/installed.ts';
import { openPage } from './sign-in/browser.ts';
import { addVirtualAuthenticator } from './sign-in/virtual-authenticator.ts';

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

/** The same for style sheets (SPEC.md 12). */
const INITIAL_CSS_BYTES = 20_000;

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

test('logs and traces are on without headers or query strings, and only its hostname reaches it', () => {
  expect(worker.config).toMatchObject({
    workersDev: false,
    previewUrls: false,
    observability: {
      redactQueryString: true,
      issues: { enabled: true },
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
      traces: { enabled: true, headSamplingRate: 1 },
    },
    placement: { mode: 'smart' },
    cache: { enabled: false },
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

test('preloads the Latin font, in its two files, and no other', () => {
  const html = files.get('index.html') ?? '';
  const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)].map(([link]) => link);

  const fonts = preloads.map((link) => /href="\/([^"]+)"/.exec(link)?.[1] ?? '');
  expect(fonts).toEqual([
    expect.stringMatching(/archivo-latin-text.*\.woff2$/),
    expect.stringMatching(/archivo-latin-titles.*\.woff2$/),
  ]);
  expect(fonts.filter((font) => !files.has(font))).toEqual([]);
});

test('declares the two Latin files that the page preloads, and not only their name', () => {
  const css = [...files].filter(([name]) => name.endsWith('.css')).map(([, source]) => source);
  const faces = css.join('').match(/@font-face\s*\{[^}]*\}/g) ?? [];
  const preloads = [...(files.get('index.html') ?? '').matchAll(/<link[^>]*rel="preload"[^>]*>/g)];
  const fonts = preloads.map(([link]) => /href="([^"]+)"/.exec(link)?.[1] ?? '');

  expect(fonts).toHaveLength(2);
  expect(fonts.filter((font) => !faces.some((face) => face.includes(font)))).toEqual([]);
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

test('the page asks for the app at once, and not after its first script has run', () => {
  const html = files.get('index.html') ?? '';

  expect(html).toMatch(/<link rel="modulepreload"[^>]*href="\/assets\/signed-in-app-[\w-]+\.js"/);
  expect(html).toMatch(/<link rel="stylesheet"[^>]*href="\/assets\/signed-in-app-[\w-]+\.css"/);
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
  // It shows none of the app.
  expect(html).not.toContain('signed-in-app');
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

test('a build with other headers makes another worker, so that devices take the headers', () => {
  const versionOf = ({ assetsDir }: BuildOutputWorker) =>
    /const VERSION = '(\w+)'/.exec(readFileSync(join(assetsDir ?? '', 'sw.js'), 'utf8'))?.[1];

  expect(versionOf(analyticsWorker)).not.toBe(versionOf(worker));
});

test.for(['/', '/setup', '/authorize?client_id=example'])(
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

test('the icon says how its text is encoded', async () => {
  const response = await server.fetch('/icon.svg');

  expect(response.headers.get('Content-Type')).toBe('image/svg+xml; charset=utf-8');
});

test.for(['yes', ''])('a build refuses "%s" for WEB_ANALYTICS', (word) => {
  expect(() => build(word, 'pipe')).toThrow('WEB_ANALYTICS must be');
});

// Or closing can wait for ever, depending on how much of it had arrived.
test('a server that closes gives up an answer that nobody read', async () => {
  const closing = await serve(worker, vars);
  await (await closing.fetch('/manifest.webmanifest')).text();
  const unread = await closing.fetch('/manifest.webmanifest');
  expect(unread.bodyUsed).toBe(false);

  await closing.close();

  expect(unread.bodyUsed).toBe(true);
});

test('a server closes though an answer that nobody read has failed', async () => {
  const closing = await serve(worker, vars);
  const leaving = new AbortController();
  const failed = await closing.fetch('/manifest.webmanifest', { signal: leaving.signal });
  leaving.abort();
  expect(failed.bodyUsed).toBe(false);

  await closing.close();

  await expect(closing.fetch('/manifest.webmanifest')).rejects.toThrow('disposed');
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

  test.for(['/', '/up-next', '/add', '/settings', '/titles/example', '/elsewhere'])(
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

  test.for(['/', '/titles/example', '/elsewhere'])(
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

describe('the notices of what ships', () => {
  const path = '/third-party-notices.txt';
  const notices = () => files.get('third-party-notices.txt') ?? '';
  const named = () => [...notices().matchAll(/^(\S+) \S+\nLicence: /gm)].map(([, name]) => name);

  test('name what the app and the Worker are built from', () => {
    const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      dependencies: Record<string, string>;
    };
    // It writes the style sheets while building, and none of its code ships.
    const { '@vanilla-extract/css': _, ...shipped } = dependencies;

    expect(named()).toEqual(expect.arrayContaining(Object.keys(shipped)));
  });

  test('name what is inside another package, and what the build tools put in', () => {
    expect(named()).toEqual(
      expect.arrayContaining([
        '@cfworker/json-schema',
        'content-type',
        '@inlang/paraglide-js',
        'rolldown',
        'vite',
      ]),
    );
    expect(named()).not.toContain('vitest');
  });

  test('hold the licence of the typeface', () => {
    expect(notices()).toContain('SIL OPEN FONT LICENSE Version 1.1');
  });

  // Signed in or not, as the licences go to whoever is given the code.
  test('are plain text that anyone can read, with the security headers', async () => {
    const response = await server.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
    expect(Object.fromEntries(response.headers)).toMatchObject(
      Object.fromEntries(
        Object.entries(securityHeaders).map(([name, value]) => [name.toLowerCase(), value]),
      ),
    );
    expect(await response.text()).toBe(notices());
  });

  test('are not kept by the service worker', () => {
    expect(files.get('sw.js')).not.toContain(path);
  });
});

test('the page describes itself, and sets the theme before it paints', () => {
  const html = files.get('index.html') ?? '';

  expect(html).toMatch(/<meta name="description" content="[^"]+"/);
  // A plain script in the head, which the browser waits for, and none written into the page.
  expect(html).toMatch(/<script\s+src="\/theme\.js"><\/script>/);
  expect(html.indexOf('/theme.js')).toBeLessThan(html.indexOf('rel="stylesheet"'));
  expect([...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>/g)]).toEqual([]);
});

// Whatever this copy says its source is, as a copy with changes says another.
test.for([
  ['/source', (source: string) => source],
  ['/source/licence', licenceAddress],
] as const)(
  'a visitor who is not signed in is sent from %s to the source',
  async ([path, address]) => {
    const source = configuration.worker.env.SOURCE_URL.value;

    // As a browser asks on a link, which the app itself would otherwise answer.
    const response = await server.fetch(path, {
      redirect: 'manual',
      headers: { 'Sec-Fetch-Mode': 'navigate' },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe(address(source));
  },
);

// The old address stays for a rollback, and for apps that are still open.
test.for(['/health', '/healthz'])('%s says nothing but the status', async (path) => {
  const response = await server.fetch(path);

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
    expect(await look(without)).toContain('/health answers 503 and not 200');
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
    expect(silent[0]).toBe('/health does not answer');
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

  // A family that is named but not declared looks like any other, so the browser is asked.
  test.for([
    ['the sign-in page', '/'],
    ['the consent page', '/authorize?client_id=example'],
  ] as const)('%s draws its heading in Archivo', async ([, path]) => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);
    await page.goto(`${vars.PUBLIC_ORIGIN}${path}`);
    await page.getByRole('heading', { level: 1 }).waitFor();

    // As text, since this file has none of the browser's types.
    const drawn = () =>
      page.evaluate(`document.fonts.ready.then(() => {
        const { fontWeight, fontStretch } = getComputedStyle(document.querySelector('h1'));
        return [...document.fonts]
          .filter((face) => face.status === 'loaded' && face.family.includes('Archivo'))
          .filter((face) => face.stretch === fontStretch && face.weight.includes(fontWeight))
          .map((face) => face.family.replaceAll('"', ''));
      })`);

    await expect.poll(drawn).toContain('Archivo Variable');
  });

  async function fillInSetup(page: Page, name: string) {
    await page.goto(`${vars.PUBLIC_ORIGIN}/setup`);
    await page.getByLabel('Setup token').fill(vars.SETUP_TOKEN);
    await page.getByLabel('Name for this passkey').fill(name);
    await page.getByRole('button', { name: 'Add passkey' }).click();
  }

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
    // Every sheet was measured, and there was one.
    const sheets = [...new Set(addresses.slice(before))]
      .map((address) => new URL(address).pathname.slice(1))
      .filter((path) => path.endsWith('.css'));
    const sheetBytes = sheets.reduce(
      (sum, path) => sum + gzipSync(files.get(path) ?? '').length,
      0,
    );
    expect(sheets).not.toEqual([]);
    expect(sheets.filter((path) => !files.has(path))).toEqual([]);
    expect(sheetBytes, sheets.join(' ')).toBeLessThanOrEqual(INITIAL_CSS_BYTES);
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

  // Only /setup itself is told not to be stored or changed, so nothing else may show the form.
  test.for(['/setup/', '/SETUP', '/Setup'])('%s is not the setup page', async (path) => {
    const { page } = await openPage(browser, signInServer, vars.PUBLIC_ORIGIN);

    await page.goto(`${vars.PUBLIC_ORIGIN}${path}`);

    await page.getByRole('button', { name: 'Sign in' }).waitFor();
    expect(await page.getByLabel('Setup token').count()).toBe(0);
  });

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
});

testTheInstalledApp(() => worker, vars);
