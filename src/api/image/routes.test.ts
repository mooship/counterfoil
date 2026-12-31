import { describe, expect, test } from 'vitest';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createInMemoryCopy } from '#application/in-memory/library-copy.ts';
import { createClosedImport } from '#application/in-memory/library-import.ts';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import type { HealthPorts } from '#application/ports/health.ts';
import { createApi, type LogEntry } from '../api.ts';

const address = 'https://images.example/lantern.jpg';
const image = { type: 'image/png', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7]) } as const;

async function setUp(stored: Parameters<typeof createInMemoryImages>[0] = { [address]: image }) {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle();
  const logs: LogEntry[] = [];
  const api = createApi({
    instance: {
      instanceName: 'Stubs',
      publicOrigin: 'https://stubs.example',
      sourceUrl: 'https://github.com/mooship/counterfoil',
      // Signs in whoever sends a cookie. How signing in works is tested in scripts/sign-in.
      ports: {
        secrets: { hash: async (token: string) => token },
        store: { findSession: async () => ({ id: 'session-1', updatedAt: new Date(0) }) },
        now: () => new Date(0),
      } as unknown as ConnectPorts,
      library: {
        ...owned.ports,
        seasons: owned.seasons,
        library: {
          ...owned.ports.library,
          findEntries: async (ids) =>
            (await owned.ports.library.findEntries(ids)).map(
              (entry) => entry && { ...entry, title: { ...entry.title, imageRef: address } },
            ),
        },
        catalogues: {
          wikidata: createInMemoryCatalogue([]),
          tvmaze: createInMemoryCatalogue([], { id: 'tvmaze' }),
        },
      },
      settings: { ...owned.ports, jobs: owned.jobs, backups: { readTakenAt: async () => null } },
      health: {} as HealthPorts,
      copy: createInMemoryCopy().copy,
      imports: createClosedImport(),
      deletion: { deleteEverything: async () => false },
      images: createInMemoryImages(stored),
      oauth: { answer: async () => new Response(null) },
      loadPage: async () => '',
      allowAttempt: async () => true,
      allowMcpRequest: async () => true,
    },
    log: (entry) => logs.push(entry),
    now: () => 0,
    newRequestId: () => 'request-1',
  });
  const get = (path: string, headers: Record<string, string> = {}) =>
    api.request(path, { headers: { Cookie: '__Host-session=example', ...headers } });
  return { api, get, id, logs };
}

describe('GET /api/image/:id', () => {
  test('gives the bytes with the type that was checked, which no browser may keep', async () => {
    const { get, id, logs } = await setUp();

    const response = await get(`/api/image/${id}`);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(image.bytes);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/png',
      'cache-control': 'no-store',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
    });
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(logs[0]?.route).toBe('/api/image/:id');
  });

  test('needs a session', async () => {
    const { api, id } = await setUp();

    const response = await api.request(`/api/image/${id}`);

    expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test('refuses what another site asks for', async () => {
    const { get, id } = await setUp();

    const response = await get(`/api/image/${id}`, { 'Sec-Fetch-Site': 'cross-site' });

    expect(response.status).toBe(403);
  });

  test.for([
    '01a2a558-f400-7001-8000-ffffffffffff',
    encodeURIComponent('https://images.example/lantern.jpg'),
  ])('finds no title at %s', async (unknown) => {
    const { get, logs } = await setUp();

    const response = await get(`/api/image/${unknown}`);

    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(logs[0]?.errorCode).toBe('title_not_found');
  });

  test('takes nothing else in the address, such as an address to fetch', async () => {
    const { get, id } = await setUp();

    const response = await get(`/api/image/${id}?url=https%3A%2F%2Fevil.example%2F`);

    expect(response.status).toBe(400);
  });

  test('says nothing of the provider when it fails', async () => {
    const { get, id, logs } = await setUp({ [address]: 'unavailable' });

    const response = await get(`/api/image/${id}`);

    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      error: { code: 'image_failed', message: 'The image could not be fetched.' },
    });
    expect(logs[0]?.errorCode).toBe('image_failed');
  });
});
