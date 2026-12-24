import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { createInMemoryCatalogueCache } from '#application/in-memory/catalogue-cache.ts';
import { createEdgeCache } from '#infrastructure/catalogue/edge-cache.ts';
import { catalogueCacheContract } from './cache-contract.ts';

const origin = 'https://stubs.example';

/** A `Cache` that holds what it is given, and shows the addresses and headers used. */
function createFakeCache() {
  const stored = new Map<string, Response>();
  return {
    stored,
    cache: {
      async match(address: string) {
        return stored.get(address)?.clone();
      },
      async put(address: string, response: Response) {
        stored.set(address, response);
      },
    },
  };
}

describe('in memory', () => {
  catalogueCacheContract(() => createInMemoryCatalogueCache(() => 0));

  test('lets an entry go once its time has passed', async () => {
    let now = 0;
    const cache = createInMemoryCatalogueCache(() => now);
    await cache.write('key', 'value', 60);

    now = 59_999;
    expect(await cache.read('key')).toBe('value');
    now = 60_000;
    expect(await cache.read('key')).toBeUndefined();
  });
});

describe('over the Workers Cache API', () => {
  catalogueCacheContract(() => {
    const { cache } = createFakeCache();
    return createEdgeCache(async () => cache, origin);
  });

  test("keys an entry under the app's own origin, for as long as asked", async () => {
    const { cache, stored } = createFakeCache();

    await createEdgeCache(async () => cache, origin).write('abc', 1, 60);

    const [[address, response] = []] = [...stored];
    expect(address).toBe('https://stubs.example/catalogue-cache/abc');
    expect(response?.headers.get('Cache-Control')).toBe('max-age=60');
  });
});

describe('in the local Workers runtime', () => {
  let folder: string;
  let server: TestHarness;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'counterfoil-cache-'));
    const adapter = resolve('src/infrastructure/catalogue/edge-cache.ts');
    writeFileSync(
      join(folder, 'worker.js'),
      `import { createEdgeCache } from ${JSON.stringify(adapter)};
      const cache = createEdgeCache(() => caches.open('catalogue'), '${origin}');
      export default {
        async fetch(request) {
          const key = new URL(request.url).pathname.slice(1);
          if (request.method === 'PUT') await cache.write(key, await request.json(), 60);
          return Response.json({ value: (await cache.read(key)) ?? 'nothing' });
        },
      };`,
    );
    const configPath = join(folder, 'wrangler.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        name: 'catalogue-cache',
        main: 'worker.js',
        compatibility_date: '2026-12-16',
        send_metrics: false,
      }),
    );
    server = createTestHarness({ workers: [{ configPath }] });
    await server.listen();
  }, 30_000);

  afterAll(async () => {
    await server.close();
    rmSync(folder, { recursive: true });
  });

  test('keeps an entry from one request to the next', async () => {
    const ask = async (key: string, init?: { method: string; body: string }) =>
      (await server.fetch(`/${key}`, init)).json();

    expect(await ask('kept')).toEqual({ value: 'nothing' });
    await ask('kept', { method: 'PUT', body: '[{"name":"Lighthouse Lane"}]' });

    expect(await ask('kept')).toEqual({ value: [{ name: 'Lighthouse Lane' }] });
    expect(await ask('other')).toEqual({ value: 'nothing' });
  });
});
