import { describe, expect, test } from 'vitest';
import { createFakeClock } from '#infrastructure/catalogue/fake-clock.ts';
import { createFakeWikidata, type Fact } from '#infrastructure/catalogue/fake-wikidata.ts';
import { createWikidataCatalogue } from '#infrastructure/catalogue/wikidata.ts';
import { catalogueContract, film, type InventedRecord } from './contract.ts';

const factsOf = (record: InventedRecord): Fact[] => [
  ['class', record.kind === 'film' ? 'Q11424' : 'Q5398426'],
  ['label', record.name, 'en'],
  [record.kind === 'film' ? 'published' : 'started', `${record.year}-01-01T00:00:00Z`],
  ['language', record.originalLanguage],
  ['imdb', record.imdbId],
  ...record.genres.map((genre): Fact => ['genre', genre, 'en']),
];

function setUp(records: readonly InventedRecord[], answer?: () => Response) {
  const items = Object.fromEntries(records.map((each) => [each.externalId, factsOf(each)]));
  return createWikidataCatalogue({
    fetch: answer ? async () => answer() : createFakeWikidata(items).fetch,
    clock: createFakeClock().clock,
    contactUrl: 'mailto:owner@example.com',
  });
}

catalogueContract((records, state) =>
  setUp(records, state === 'down' ? () => new Response('', { status: 503 }) : undefined),
);

describe('a provider over the network', () => {
  const { signal } = new AbortController();

  test.each([
    ['refuses for being asked too often', 429, 'rate_limited'],
    ['answers with something unreadable', 200, 'bad_response'],
  ])('is named when it %s', async (_case, status, reason) => {
    const provider = setUp([film], () => new Response('{"error":{}}', { status }));

    await expect(provider.search({ text: 'lighthouse' }, signal)).rejects.toMatchObject({
      provider: 'wikidata',
      reason,
    });
  });

  test('cleans what it is sent', async () => {
    const dirty = { ...film, name: '<b>Paper</b>\u202E Lighthouse\u0007' };

    const found = await setUp([dirty]).getTitle(dirty.externalId, signal);

    expect(found?.name).toBe('Paper Lighthouse');
  });
});
