import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { createFakeTvmaze } from '#infrastructure/catalogue/fake-tvmaze.ts';
import { createFakeWikidata } from '#infrastructure/catalogue/fake-wikidata.ts';
import { createD1LibraryImport } from '#infrastructure/d1/library-import.ts';
import { createMemoryKv } from './connect/memory-kv.ts';
import { createExamples, saveAll } from './storage/examples.ts';
import { createD1Storage, openD1Storage } from './storage/storage-under-test.ts';

const { env } = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock('cloudflare:workers', async (original) => ({ ...(await original<object>()), env }));

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await local.close();
});

test('the trigger forgets an old import, and stores the seasons in the database, from TVmaze and not from the cache', async () => {
  const make = createExamples();
  const title = make.title({
    kind: 'series',
    externalIds: [{ provider: 'tvmaze', externalId: '900001' }],
  });
  const stub = make.stub(title);
  const viewing = make.viewing(stub, '2025-01-15', { seasonNumber: 1 });
  const { library, jobs, seasons } = createD1Storage(local.d1);
  await saveAll(library, [make.creation({ title, stub, viewings: [viewing] })]);

  const imports = createD1LibraryImport(local.d1, make.newId);
  const about = {
    format: 'counterfoil-library',
    version: 1,
    exportedAt: new Date(0),
    preferences: null,
    counts: { titles: 0, stubs: 0, viewings: 0, suggestions: 0, tasteRules: 0, changes: 0 },
  } as const;
  const TWO_DAYS_MS = 48 * 60 * 60 * 1000;
  await imports.start(make.newId(), about, new Date(Date.now() - TWO_DAYS_MS));

  const next = { number: 2, name: '', episodeOrder: 6, premiereDate: '2025-06-01' };
  const due = { number: 3, name: '', episodeOrder: null, premiereDate: '2027-04-01' };
  const show = { id: 900001, name: 'Lighthouse Lane', genres: [] };
  const fake = createFakeTvmaze([show], { 900001: [next, due] });
  const openCache = vi.fn(async () => ({ match: async () => undefined, put: async () => {} }));
  const log = vi.fn();
  const wikidata = createFakeWikidata({
    Q900001: [
      ['class', 'Q5398426'],
      ['label', 'Lighthouse Lane', 'en'],
      ['tvmaze', '900001'],
    ],
  });
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    (url.startsWith('https://query.wikidata.org/') ? wikidata : fake).fetch(url, init),
  );
  vi.stubGlobal('caches', { open: openCache });
  // The Worker takes the console over, which must be another than the one the tests write to.
  vi.stubGlobal('console', { info: log });
  Object.assign(env, {
    DB: local.d1,
    // Looked at as the Worker starts, but no part of this.
    OAUTH_KV: createMemoryKv(() => 0).kv,
    INSTANCE_NAME: 'Stubs',
    PUBLIC_ORIGIN: 'http://localhost:5173',
    CONTACT_URL: 'https://example.com/contact',
    WEB_ANALYTICS: 'off',
    SETUP_TOKEN: `${'A'.repeat(43)}=`,
  });
  const { default: worker } = await import('../src/worker.ts');

  await worker.scheduled();

  expect(log.mock.calls).toEqual([[expect.objectContaining({ route: 'scheduled', status: 200 })]]);
  expect(await imports.find()).toEqual({ waiting: null, finished: null });
  expect(await jobs.listRuns()).toMatchObject([{ name: 'first_seasons', done: 1, failed: 0 }]);
  const { items } = await seasons.listNew(
    { includeDropped: false, today: '2026-12-28' },
    { limit: 10 },
  );
  expect(items.map(({ season }) => season.number)).toEqual([3, 2]);
  // One that is only announced has its day too.
  expect(items[0]?.season).toMatchObject({ premieredOn: '2027-04-01' });
  expect(fake.requests).toHaveLength(1);

  // The weekly run has its turn once nothing is new, and nothing is asked of the same series twice.
  await worker.scheduled();
  const runs = await jobs.listRuns();
  expect(runs).toContainEqual(expect.objectContaining({ name: 'season_refresh', done: 1 }));
  expect(openCache).not.toHaveBeenCalled();
  expect(wikidata.requests).toEqual([]);

  // And with no season to ask about, the record that the series was saved without is found.
  const asked = fake.requests.length;
  await worker.scheduled();
  const [entry] = await library.findEntries([title.id]);
  expect(entry?.title.externalIds).toContainEqual({ provider: 'wikidata', externalId: 'Q900001' });
  expect(fake.requests).toHaveLength(asked);
});
