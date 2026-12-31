import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { z } from 'zod';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createInMemoryCopy } from '#application/in-memory/library-copy.ts';
import { createClosedImport } from '#application/in-memory/library-import.ts';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import type { HealthPorts } from '#application/ports/health.ts';
import { nameSetSchema } from '#domain/record.ts';
import { createApi, type LogEntry } from './api.ts';
import { readJsonBody } from './json-body.ts';

const signedIn = { Origin: 'https://stubs.example', Cookie: '__Host-session=example' };

function exampleApi({
  ping = async () => {},
  timer = { sleep: () => new Promise<void>(() => {}) },
  configured = true,
}: Partial<HealthPorts['database'] & { timer: HealthPorts['timer']; configured: boolean }> = {}) {
  const logs: LogEntry[] = [];
  let time = 1000;
  const { ports, jobs, seasons } = createTestLibrary();
  const api = createApi({
    instance: configured
      ? {
          health: { database: { ping }, timer },
          instanceName: 'Stubs',
          publicOrigin: 'https://stubs.example',
          sourceUrl: 'https://github.com/someone/fork',
          // Signs in whoever sends a cookie. How signing in works is tested in scripts/sign-in.
          ports: {
            secrets: { hash: async (token: string) => token },
            store: {
              findSession: async () => ({
                id: 'session-1',
                updatedAt: new Date(0),
                expiresAt: new Date(0),
              }),
              readLibraryMarks: async () => ({ firstSetup: null, lastDeletionId: null }),
            },
            now: () => new Date(0),
          } as unknown as ConnectPorts,
          library: {
            ...ports,
            seasons,
            catalogues: {
              wikidata: createInMemoryCatalogue([]),
              tvmaze: createInMemoryCatalogue([], { id: 'tvmaze' }),
            },
          },
          settings: { ...ports, jobs, backups: { readTakenAt: async () => null } },
          copy: createInMemoryCopy().copy,
          imports: createClosedImport(),
          deletion: { deleteEverything: async () => false },
          images: createInMemoryImages(),
          oauth: { answer: async () => new Response(null) },
          loadPage: async () => '',
          allowAttempt: async () => true,
          allowMcpRequest: async () => true,
        }
      : undefined,
    log: (entry) => logs.push(entry),
    now: () => {
      time += 5;
      return time;
    },
    newRequestId: () => 'request-1',
  });
  return { api, logs };
}

test.for([
  '/authorize',
  '/authorize?client_id=x',
  '/authorize/x',
  '/api/passkeys',
  '/api/auth/missing',
  '/api/missing',
  '/mcp',
  '/health',
  '/setup',
])('%s never allows the script of Web Analytics', async (path) => {
  const { api } = exampleApi();

  const response = await api.request(path);

  expect(response.headers.get('Content-Security-Policy')).not.toContain('cloudflare');
});

test.for([
  ['/source', 'https://github.com/someone/fork'],
  ['/source/licence', 'https://github.com/someone/fork/blob/main/LICENSE'],
])('%s sends anyone, signed in or not, to what this copy runs', async ([path = '', address]) => {
  const { api } = exampleApi();

  const response = await api.request(path);

  expect(response.status).toBe(302);
  expect(response.headers.get('Location')).toBe(address);
  expect(response.headers.get('Set-Cookie')).toBeNull();
});

test('logs each request by its route', async () => {
  const { api, logs } = exampleApi();

  await api.request('/manifest.webmanifest?private=yes');

  expect(logs).toEqual([
    { requestId: 'request-1', route: '/manifest.webmanifest', status: 200, durationMs: 5 },
  ]);
});

test('logs a route that answers every method', async () => {
  const { api, logs } = exampleApi();

  await api.request('/mcp', { method: 'POST' });

  expect(logs[0]?.route).toBe('/mcp');
});

test('a route can set its own policy, and keeps the other headers', async () => {
  const { api } = exampleApi();
  api.get('/own', () => new Response(null, { headers: { 'Referrer-Policy': 'same-origin' } }));

  const { headers } = await api.request('/own');

  expect(headers.get('Referrer-Policy')).toBe('same-origin');
  expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(headers.get('Cache-Control')).toBe('no-store');
});

test('answers a bug with a plain error, and logs only its code', async () => {
  const { api, logs } = exampleApi();
  api.get('/api/broken/:id', () => {
    throw new Error('private details');
  });

  const response = await api.request('/api/broken/private-title', { headers: signedIn });

  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('private');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
  expect(logs).toEqual([
    {
      requestId: 'request-1',
      route: '/api/broken/:id',
      status: 500,
      durationMs: 5,
      errorCode: 'internal',
      errorType: 'Error',
      errorStack: expect.any(Array),
    },
  ]);
});

/** What is logged of a route that throws this. */
async function loggedOf(thrown: Error) {
  const { api, logs } = exampleApi();
  api.get('/api/broken', () => {
    throw thrown;
  });
  await api.request('/api/broken', { headers: signedIn });
  return logs[0];
}

test('logs the type of a bug and where it happened, and never what its message says', async () => {
  const message = 'sealed\n    at sealed (sealed.js:1:1)\nsealed';
  const bug = new TypeError(message, { cause: new Error('sealed cause') });

  const entry = await loggedOf(bug);

  expect(entry?.errorType).toBe('TypeError');
  expect(entry?.errorStack?.[0]).toMatch(/^at .*api\.test\.ts:\d+:\d+/);
  expect(JSON.stringify(entry)).not.toContain('sealed');
});

test('logs the class of a bug, whatever name it was given', async () => {
  class BrokenPromise extends Error {}
  const bug = new BrokenPromise('sealed');
  bug.name = 'sealed';

  const entry = await loggedOf(bug);

  expect(entry?.errorType).toBe('BrokenPromise');
  expect(JSON.stringify(entry)).not.toContain('sealed');
});

test.for([
  ['no stack', undefined],
  ['a stack that is no text', ['sealed']],
  [
    'a stack without its message',
    'Error: a much longer old message here\n    at sealed (sealed.js:1:1)',
  ],
  ['a stack of another form', 'broken@sealed.js:1:1'],
] as const)('logs no stack of a bug with %s', async ([, stack]) => {
  const bug = new Error('invented words');
  Object.defineProperty(bug, 'stack', { value: stack });

  const entry = await loggedOf(bug);

  expect(entry).toMatchObject({ errorCode: 'internal', errorType: 'Error' });
  expect(entry?.errorStack).toEqual([]);
});

test('logs no stack of a bug whose message was emptied, as nothing says where it ended', async () => {
  const bug = new Error('sealed\n    at sealed (sealed.js:1:1)');
  // Read first, so that the stack is made with the message in it.
  expect(bug.stack).toContain('sealed.js');
  bug.message = '';

  const entry = await loggedOf(bug);

  expect(entry?.errorStack).toEqual([]);
});

test('logs only the lines of a stack that are places in the code', async () => {
  const bug = new Error('sealed words');
  Object.defineProperty(bug, 'stack', {
    value: [
      'Error: sealed words that were since taken out',
      'sealed',
      '    at sealed words',
      '    at answer (index.js:2:30)',
      '    at async Object.fetch (index.js:4:5)',
      '    at index.js:6:7',
    ].join('\n'),
  });

  const entry = await loggedOf(bug);

  expect(entry?.errorStack).toEqual([
    'at answer (index.js:2:30)',
    'at async Object.fetch (index.js:4:5)',
    'at index.js:6:7',
  ]);
});

test.for([
  [100 * 1024, 200],
  [100 * 1024 + 1, 413],
] as const)(
  'a body of %i bytes is answered with %i, whether or not its size is declared',
  async ([size, status]) => {
    const { api } = exampleApi();
    api.post('/api/echo', async (context) => {
      await context.req.text();
      return context.body(null);
    });
    const body = 'x'.repeat(size);

    const declared = await api.request('/api/echo', {
      method: 'POST',
      headers: { ...signedIn, 'Content-Length': String(size) },
      body,
    });
    const streamed = await api.request('/api/echo', {
      method: 'POST',
      headers: signedIn,
      body: new Blob([body]).stream(),
      duplex: 'half',
    } as RequestInit);

    expect([declared.status, streamed.status]).toEqual([status, status]);
  },
);

test.for([
  ['a valid body', 'application/json', '{"name":"Silt"}', true],
  ['a declared character set', 'application/json; charset=utf-8', '{"name":"Silt"}', true],
  ['an unknown field', 'application/json', '{"name":"Silt","extra":1}', false],
  [
    'an unknown field inside',
    'application/json',
    '{"name":"Silt","cast":[{"as":"Ada","x":1}]}',
    false,
  ],
  ['a known field inside', 'application/json', '{"name":"Silt","cast":[{"as":"Ada"}]}', true],
  ['a name given twice', 'application/json', '{"name":"Silt","tags":["cosy","cosy"]}', true],
  ['a missing field', 'application/json', '{}', false],
  ['broken JSON', 'application/json', '{"name":', false],
  ['JSON sent as plain text', 'text/plain', '{"name":"Silt"}', false],
  ['no content type', '', '{"name":"Silt"}', false],
] as const)('reading a JSON body: %s', async ([, contentType, body, accepted]) => {
  const api = new Hono();
  api.post('/', async (context) => {
    const body = await readJsonBody(
      context,
      z.object({
        name: z.string(),
        cast: z.array(z.object({ as: z.string() })).optional(),
        tags: nameSetSchema.optional(),
      }),
    );
    return context.json(body !== undefined);
  });

  const response = await api.request('/', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  });

  expect(await response.json()).toBe(accepted);
});

test('the manifest is under the name of the instance, and anyone may read it', async () => {
  const { api } = exampleApi();

  const response = await api.request('/manifest.webmanifest');

  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toMatch(/^application\/manifest\+json/);
  expect(await response.json()).toMatchObject({
    name: 'Stubs',
    short_name: 'Stubs',
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    lang: 'en-GB',
  });
});

test('the content policy allows one Trusted Types policy, by name', async () => {
  const { api } = exampleApi();

  const { headers } = await api.request('/health');

  expect(headers.get('Content-Security-Policy')).toContain(
    "require-trusted-types-for 'script'; trusted-types service-worker",
  );
});

test.for(['GET', 'HEAD'])('%s /health says only that all is well, to anyone', async (method) => {
  const { api, logs } = exampleApi();

  const response = await api.request('/health', { method });

  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await response.text()).toBe(method === 'HEAD' ? '' : '{"status":"ok"}');
  // Asked once a minute, so success is not worth a line.
  expect(logs).toEqual([]);
});

test.for(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
  '%s /health is not answered with 200',
  async (method) => {
    const { api } = exampleApi();

    const response = await api.request('/health', { method });

    expect(response.status).toBe(404);
  },
);

test.for([
  ['fails', { ping: () => Promise.reject(new Error('private details')) }],
  ['takes too long', { ping: () => new Promise<void>(() => {}), timer: { sleep: async () => {} } }],
] as const)('/health when the database %s', async ([, database]) => {
  const { api, logs } = exampleApi(database);

  const response = await api.request('/health');

  expect(response.status).toBe(503);
  expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.text()).toBe('{"status":"unavailable"}');
  expect(logs).toEqual([
    {
      requestId: 'request-1',
      route: '/health',
      status: 503,
      durationMs: 5,
      errorCode: 'database_unavailable',
    },
  ]);
});

test('/health of an instance with wrong settings is refused, and logged', async () => {
  const { api, logs } = exampleApi({ configured: false });

  const response = await api.request('/health');

  expect(response.status).toBe(503);
  expect(logs).toMatchObject([{ status: 503, errorCode: 'misconfigured' }]);
});

// A browser writes a refused answer to its console, so this asks with no refusal (SPEC.md 12).
test.for([
  ['someone signed in', signedIn, 200],
  ['no one', {}, 204],
] as const)('says without a refusal that %s is there', async ([, headers, status]) => {
  const { api } = exampleApi();

  const response = await api.request('/api/auth/session', { headers });

  expect(response.status).toBe(status);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
});
