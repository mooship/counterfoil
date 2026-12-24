import { describe, expect, test } from 'vitest';
import type { ProviderId } from '#domain/catalogue.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';
import { searchCatalogues } from './search-catalogues.ts';

const { signal } = new AbortController();

function record(
  provider: ProviderId,
  externalId: string,
  values: Partial<CatalogueTitle> = {},
  ids: Record<string, string> = {},
): CatalogueTitle {
  return {
    externalId,
    kind: 'series',
    name: 'Lighthouse Lane',
    originalName: null,
    alternativeNames: [],
    year: null,
    endYear: null,
    runtimeMinutes: null,
    originalLanguage: null,
    overview: null,
    imageRef: null,
    seasons: [],
    genres: [],
    externalIds: Object.entries({ [provider]: externalId, ...ids }).map(([name, id]) => ({
      provider: name,
      externalId: id,
    })),
    source: provider,
    sourceLicence: provider === 'tvmaze' ? 'CC-BY-SA-4.0' : 'CC0-1.0',
    ...values,
  };
}

function search(wikidata: CatalogueTitle[], tvmaze: CatalogueTitle[], down: ProviderId[] = []) {
  const catalogue = (id: ProviderId, titles: CatalogueTitle[]) =>
    createInMemoryCatalogue(titles, { id, isDown: down.includes(id) });
  // Given in the other order than the one that decides a field.
  return searchCatalogues(
    [catalogue('tvmaze', tvmaze), catalogue('wikidata', wikidata)],
    { text: 'lighthouse' },
    signal,
  );
}

const recordsOf = async (wikidata: CatalogueTitle[], tvmaze: CatalogueTitle[]) => {
  const { matches } = await search(wikidata, tvmaze);
  return matches.map(({ records }) => records.map(({ externalId }) => externalId).join('+'));
};

describe('merging', () => {
  test('joins records that share an external ID', async () => {
    const imdb = { imdb: 'tt9900001' };

    expect(
      await recordsOf([record('wikidata', 'Q1', {}, imdb)], [record('tvmaze', '7', {}, imdb)]),
    ).toEqual(['Q1+7']);
    expect(
      await recordsOf([record('wikidata', 'Q1', {}, { tvmaze: '7' })], [record('tvmaze', '7')]),
    ).toEqual(['Q1+7']);
  });

  test('never joins records whose IMDb IDs disagree, though one names the other', async () => {
    const one = { imdb: 'tt9900001' };
    const two = { imdb: 'tt9900002' };

    expect(
      await recordsOf(
        // Q1 has the wrong TVmaze ID: show 5 is Q2.
        [record('wikidata', 'Q1', {}, { ...one, tvmaze: '5' }), record('wikidata', 'Q2', {}, two)],
        [record('tvmaze', '5', {}, two)],
      ),
    ).toEqual(['Q1', 'Q2+5']);
  });

  test('keeps two titles with the same name and year apart', async () => {
    const values = { year: 2004, originalLanguage: 'en', genres: ['comedy'] };

    expect(
      await recordsOf(
        [record('wikidata', 'Q1', values, { imdb: 'tt9900001' })],
        [record('tvmaze', '7', values, { imdb: 'tt9900002' })],
      ),
    ).toEqual(['Q1', '7']);
    expect(
      await recordsOf([record('wikidata', 'Q1', values)], [record('tvmaze', '7', values)]),
    ).toEqual(['Q1', '7']);
  });

  test('never joins a film to a series', async () => {
    const imdb = { imdb: 'tt9900001' };

    expect(
      await recordsOf(
        [record('wikidata', 'Q1', { kind: 'film' }, imdb)],
        [record('tvmaze', '7', {}, imdb)],
      ),
    ).toEqual(['Q1', '7']);
  });

  test('never joins two records of one catalogue, and takes each only once', async () => {
    const imdb = { imdb: 'tt9900001' };

    expect(
      await recordsOf(
        [record('wikidata', 'Q1', {}, imdb), record('wikidata', 'Q2', {}, imdb)],
        [record('tvmaze', '7', {}, imdb), record('tvmaze', '8', {}, imdb)],
      ),
    ).toEqual(['Q1+7', 'Q2+8']);
  });

  test("prefers the record that names the other's ID to one that shares a third", async () => {
    const imdb = { imdb: 'tt9900001' };

    expect(
      await recordsOf(
        [record('wikidata', 'Q1', {}, { ...imdb, tvmaze: '8' })],
        [record('tvmaze', '7', {}, imdb), record('tvmaze', '8')],
      ),
    ).toEqual(['Q1+8', '7']);
  });
});

test('takes each field from Wikidata, and from TVmaze what Wikidata lacks', async () => {
  const { matches, failures } = await search(
    [
      record(
        'wikidata',
        'Q1',
        { name: 'Lighthouse Lane', originalName: 'Fyrvägen', year: 2004, genres: [] },
        { imdb: 'tt9900001', tvmaze: '5' },
      ),
    ],
    [
      record(
        'tvmaze',
        '7',
        {
          name: 'Lighthouse Lane (SE)',
          year: 2005,
          endYear: 2009,
          originalLanguage: 'sv',
          genres: ['comedy'],
        },
        { imdb: 'tt9900001' },
      ),
    ],
  );

  expect(failures).toEqual([]);
  expect(matches).toEqual([
    {
      kind: 'series',
      name: 'Lighthouse Lane',
      originalName: 'Fyrvägen',
      year: 2004,
      endYear: 2009,
      originalLanguage: 'sv',
      genres: ['comedy'],
      // TVmaze's own record says which ID it has there.
      externalIds: [
        { provider: 'wikidata', externalId: 'Q1' },
        { provider: 'imdb', externalId: 'tt9900001' },
        { provider: 'tvmaze', externalId: '7' },
      ],
      records: [
        { provider: 'wikidata', externalId: 'Q1' },
        { provider: 'tvmaze', externalId: '7' },
      ],
      source: 'wikidata+tvmaze',
      sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
      credits: [
        expect.objectContaining({ url: 'https://www.wikidata.org/wiki/Q1' }),
        expect.objectContaining({ url: 'https://www.tvmaze.com/shows/7' }),
      ],
    },
  ]);
});

test("keeps each catalogue's best matches first", async () => {
  expect(
    await recordsOf(
      [record('wikidata', 'Q1'), record('wikidata', 'Q2', {}, { tvmaze: '7' })],
      [record('tvmaze', '7'), record('tvmaze', '8')],
    ),
  ).toEqual(['Q1', 'Q2+7', '8']);
});

describe('a catalogue that fails', () => {
  test.each<[ProviderId, string]>([
    ['wikidata', '7'],
    ['tvmaze', 'Q1'],
  ])('is named when it is %s, and the other still answers', async (down, found) => {
    const { matches, failures } = await search(
      [record('wikidata', 'Q1')],
      [record('tvmaze', '7')],
      [down],
    );

    expect(failures).toEqual([{ provider: down, reason: 'unavailable' }]);
    expect(matches.map(({ records }) => records[0]?.externalId)).toEqual([found]);
  });

  test('leaves a bug to throw, and an abort to abort', async () => {
    const broken = {
      ...createInMemoryCatalogue([]),
      search: async () => {
        throw new TypeError('a bug');
      },
    };

    await expect(searchCatalogues([broken], { text: 'a' }, signal)).rejects.toThrow('a bug');
    const reason = new Error('No longer wanted');
    await expect(
      searchCatalogues([createInMemoryCatalogue([])], { text: 'a' }, AbortSignal.abort(reason)),
    ).rejects.toBe(reason);
  });
});
