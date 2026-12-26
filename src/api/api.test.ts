import { Hono } from 'hono';
import { expect, test } from 'vitest';
import { z } from 'zod';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createInMemoryCopy } from '#application/in-memory/library-copy.ts';
import { createClosedImport } from '#application/in-memory/library-import.ts';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import { nameSetSchema } from '#domain/record.ts';
import { createApi, type LogEntry } from './api.ts';
import { readJsonBody } from './json-body.ts';

const signedIn = { Origin: 'https://stubs.example', Cookie: '__Host-session=example' };

function exampleApi() {
  const logs: LogEntry[] = [];
  let time = 1000;
  const { ports, jobs, seasons } = createTestLibrary();
  const api = createApi({
    instance: {
      instanceName: 'Stubs',
      contactUrl: 'https://stubs.example/contact',
      webAnalytics: false,
      publicOrigin: 'https://stubs.example',
      // Signs in whoever sends a cookie. How signing in works is tested in scripts/sign-in.
      ports: {
        secrets: { hash: async (token: string) => token },
        store: { findSession: async () => ({ id: 'session-1', updatedAt: new Date(0) }) },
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
      settings: { ...ports, jobs },
      copy: createInMemoryCopy().copy,
      imports: createClosedImport(),
      images: createInMemoryImages(),
      oauth: { answer: async () => new Response(null) },
      loadPage: async () => '',
      allowAttempt: async () => true,
      allowMcpRequest: async () => true,
    },
    log: (entry) => logs.push(entry),
    now: () => {
      time += 5;
      return time;
    },
    newRequestId: () => 'request-1',
  });
  return { api, logs };
}

test('logs each request by its route', async () => {
  const { api, logs } = exampleApi();

  await api.request('/healthz?private=yes');

  expect(logs).toEqual([{ requestId: 'request-1', route: '/healthz', status: 200, durationMs: 5 }]);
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
    },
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

  const { headers } = await api.request('/healthz');

  expect(headers.get('Content-Security-Policy')).toContain(
    "require-trusted-types-for 'script'; trusted-types service-worker",
  );
});
