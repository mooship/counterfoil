import { describe, expect, test } from 'vitest';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryCatalogueCache } from '#application/in-memory/catalogue-cache.ts';
import type { CatalogueCache } from '#application/ports/catalogue-cache.ts';
import type { CatalogueProvider, CatalogueTitle } from '#application/ports/catalogue-provider.ts';
import { withCache } from '#infrastructure/catalogue/cached-catalogue.ts';
import { catalogueContract, type InventedRecord } from './contract.ts';

const { signal } = new AbortController();
const day = 24 * 60 * 60 * 1000;

const lane: CatalogueTitle = {
  externalId: '900001',
  kind: 'series',
  name: 'Lighthouse Lane',
  originalName: null,
  alternativeNames: [],
  year: 2004,
  endYear: null,
  runtimeMinutes: 30,
  originalLanguage: 'en',
  overview: 'A street by the sea.',
  imageRef: 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg',
  seasons: [{ number: 1, name: null, episodeCount: 6, premieredOn: '2004-03-01' }],
  genres: ['comedy'],
  externalIds: [{ provider: 'tvmaze', externalId: '900001' }],
  source: 'tvmaze',
  sourceLicence: 'CC-BY-SA-4.0',
};

/** A provider that notes what reaches it, behind a cache with a clock of its own. */
function setUp(titles: readonly CatalogueTitle[] = [lane]) {
  let now = 0;
  const memory = createInMemoryCatalogueCache(() => now);
  const keys: string[] = [];
  const kept = new Map<string, unknown>();
  const cache: CatalogueCache = {
    read: memory.read,
    async write(key, value, seconds) {
      keys.push(key);
      kept.set(key, value);
      await memory.write(key, value, seconds);
    },
  };
  const inner = createInMemoryCatalogue(titles, { id: 'tvmaze' });
  const asked: string[] = [];
  const provider: CatalogueProvider = {
    id: inner.id,
    search(query, signal) {
      asked.push(`search ${query.text} ${query.kind}`);
      return inner.search(query, signal);
    },
    getTitle(externalId, signal) {
      asked.push(`title ${externalId}`);
      return inner.getTitle(externalId, signal);
    },
  };
  return {
    catalogue: withCache(provider, cache),
    provider,
    cache,
    asked,
    keys,
    kept,
    pass(milliseconds: number) {
      now += milliseconds;
    },
  };
}

test('asks for the same search once a day', async () => {
  const { catalogue, asked, pass } = setUp();

  const first = await catalogue.search({ text: 'lighthouse' }, signal);
  pass(day - 1);
  expect(await catalogue.search({ text: 'lighthouse' }, signal)).toEqual(first);
  expect(asked).toHaveLength(1);

  pass(1);
  await catalogue.search({ text: 'lighthouse' }, signal);
  expect(asked).toHaveLength(2);
});

test('asks for the same title once in 30 days', async () => {
  const { catalogue, asked, pass } = setUp();

  const first = await catalogue.getTitle('900001', signal);
  pass(30 * day - 1);
  expect(await catalogue.getTitle('900001', signal)).toEqual(first);
  expect(asked).toHaveLength(1);

  pass(1);
  await catalogue.getTitle('900001', signal);
  expect(asked).toHaveLength(2);
});

test('never answers one question with the answer to another', async () => {
  const { catalogue, asked, keys } = setUp();
  const searches = [
    { text: 'lighthouse' },
    { text: 'lighthouse', kind: 'series' as const },
    { text: 'lighthouse', kind: 'film' as const },
    { text: 'Lighthouse lane' },
    { text: 'lighthouse","series' },
    { text: '900001' },
  ];

  for (const query of searches) await catalogue.search(query, signal);
  await catalogue.getTitle('900001', signal);
  expect(asked).toHaveLength(searches.length + 1);
  expect(new Set(keys).size).toBe(searches.length + 1);
});

test('keeps providers apart in one cache', async () => {
  const { catalogue, cache } = setUp();
  // An empty answer would pass any check made on reading, so only the key can tell.
  const wikidata = withCache(createInMemoryCatalogue([], { id: 'wikidata' }), cache);

  expect(await wikidata.search({ text: 'lighthouse' }, signal)).toEqual([]);
  expect(await catalogue.search({ text: 'lighthouse' }, signal)).toHaveLength(1);
});

test('puts no search text in a key', async () => {
  const { catalogue, keys } = setUp();

  await catalogue.search({ text: 'a private thought' }, signal);

  expect(keys).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/)]);
});

test('keeps no failure, and no missing title', async () => {
  const down = createInMemoryCatalogue([], { id: 'tvmaze', isDown: true });
  const { cache, keys, catalogue } = setUp();

  await expect(withCache(down, cache).search({ text: 'a' }, signal)).rejects.toThrow('unavailable');
  await expect(withCache(down, cache).getTitle('1', signal)).rejects.toThrow('unavailable');
  expect(await catalogue.getTitle('999999', signal)).toBeNull();

  expect(keys).toEqual([]);
});

test.each([
  ['is not a title at all', 'nonsense'],
  ['has an image elsewhere', { ...lane, imageRef: 'https://evil.example/1.jpg' }],
  ['came from another provider', { ...lane, source: 'wikidata' }],
  ['has no seasons', { ...lane, seasons: undefined }],
])('asks again when what is kept %s', async (_case, replacement) => {
  const { catalogue, cache, asked, keys } = setUp();
  await catalogue.getTitle('900001', signal);
  await cache.write(keys[0] ?? '', replacement, 60);

  expect(await catalogue.getTitle('900001', signal)).toMatchObject({ name: lane.name });
  expect(asked).toHaveLength(2);
});

test('checks a kept search too', async () => {
  const { catalogue, cache, asked, keys } = setUp();
  await catalogue.search({ text: 'lighthouse' }, signal);
  await cache.write(keys[0] ?? '', [{ name: 7 }], 60);

  expect(await catalogue.search({ text: 'lighthouse' }, signal)).toHaveLength(1);
  expect(asked).toHaveLength(2);
});

test('answers all the same when the cache fails', async () => {
  const { provider } = setUp();
  const broken: CatalogueCache = {
    read: async () => Promise.reject(new Error('no')),
    write: async () => Promise.reject(new Error('no')),
  };

  const catalogue = withCache(provider, broken);

  expect(await catalogue.search({ text: 'lighthouse' }, signal)).toHaveLength(1);
  expect(await catalogue.getTitle('900001', signal)).toMatchObject({ name: lane.name });
});

test('does not answer a call that was aborted, even from the cache', async () => {
  const { catalogue } = setUp();
  await catalogue.getTitle('900001', signal);
  const reason = new Error('No longer wanted');

  await expect(catalogue.getTitle('900001', AbortSignal.abort(reason))).rejects.toBe(reason);
});

const titleOf = ({ imdbId, ...record }: InventedRecord): CatalogueTitle => ({
  ...lane,
  ...record,
  imageRef: null,
  seasons: [],
  runtimeMinutes: null,
  overview: null,
  externalIds: [
    { provider: 'imdb', externalId: imdbId },
    { provider: 'wikidata', externalId: record.externalId },
  ],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
});

describe('a cached provider', () => {
  catalogueContract((records, state) =>
    withCache(
      createInMemoryCatalogue(records.map(titleOf), { isDown: state === 'down' }),
      createInMemoryCatalogueCache(() => 0),
    ),
  );
});
