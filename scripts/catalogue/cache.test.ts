import { Miniflare } from 'miniflare';
import { build, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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
  let runtime: Miniflare;

  beforeAll(async () => {
    const [bundle] = (await build({
      configFile: false,
      logLevel: 'error',
      build: {
        write: false,
        lib: { entry: 'src/infrastructure/catalogue/edge-cache.ts', formats: ['es'] },
      },
    })) as Rolldown.RolldownOutput[];
    const adapter = bundle?.output[0].code ?? '';
    const worker = `import { createEdgeCache } from './adapter.js';
      const cache = createEdgeCache(() => caches.open('catalogue'), '${origin}');
      export default {
        async fetch(request) {
          const key = new URL(request.url).pathname.slice(1);
          if (request.method === 'PUT') await cache.write(key, await request.json(), 60);
          return Response.json({ value: (await cache.read(key)) ?? 'nothing' });
        },
      };`;
    runtime = new Miniflare({
      cf: false,
      enableDevRegistry: false,
      logRequests: false,
      workers: [
        {
          config: {
            name: 'catalogue-cache',
            compatibilityDate: '2026-12-16',
            manifest: {
              mainModule: 'worker.js',
              modules: {
                'worker.js': { type: 'esm', contents: worker },
                'adapter.js': { type: 'esm', contents: adapter },
              },
            },
          },
        },
      ],
    });
    await runtime.ready;
  }, 30_000);

  afterAll(() => runtime.dispose());

  test('keeps an entry from one request to the next', async () => {
    const ask = async (key: string, init?: { method: string; body: string }) =>
      (await runtime.dispatchFetch(`http://localhost/${key}`, init)).json();

    expect(await ask('kept')).toEqual({ value: 'nothing' });
    await ask('kept', { method: 'PUT', body: '[{"name":"Lighthouse Lane"}]' });

    expect(await ask('kept')).toEqual({ value: [{ name: 'Lighthouse Lane' }] });
    expect(await ask('other')).toEqual({ value: 'nothing' });
  });
});
