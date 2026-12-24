import { describe, expect, test } from 'vitest';
import { type AddFromCatalogues, addFromCataloguesSchema } from '#domain/catalogue.ts';
import { addFromCatalogues } from './add-from-catalogues.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';

const { signal } = new AbortController();
const owner = { actor: 'owner', clientId: null, clientName: null } as const;

const base: CatalogueTitle = {
  externalId: 'Q900001',
  kind: 'series',
  name: 'Lantern Bay',
  originalName: 'Baie des Lanternes',
  alternativeNames: ['The Bay'],
  year: 1987,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: 'fr',
  overview: null,
  imageRef: null,
  seasons: [],
  genres: ['drama'],
  externalIds: [
    { provider: 'imdb', externalId: 'tt9900001' },
    { provider: 'wikidata', externalId: 'Q900001' },
  ],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
};
const show: CatalogueTitle = {
  ...base,
  externalId: '900001',
  name: 'Lantern Bay (FR)',
  originalName: null,
  alternativeNames: [],
  year: 1988,
  endYear: 1990,
  runtimeMinutes: 50,
  overview: 'A street by the sea.',
  imageRef: 'https://static.tvmaze.com/one.jpg',
  genres: ['crime'],
  externalIds: [
    { provider: 'imdb', externalId: 'tt9900001' },
    { provider: 'tvmaze', externalId: '900001' },
  ],
  source: 'tvmaze',
  sourceLicence: 'CC-BY-SA-4.0',
};
const both = [
  { provider: 'tvmaze', externalId: '900001' },
  { provider: 'wikidata', externalId: 'Q900001' },
] as const;

type Down = { wikidata?: boolean; tvmaze?: boolean };

function setUp({
  records = [base, show],
  down = {},
}: {
  records?: CatalogueTitle[];
  down?: Down;
} = {}) {
  const library = createTestLibrary();
  const from = (id: 'wikidata' | 'tvmaze') =>
    createInMemoryCatalogue(
      records.filter(({ source }) => source === id),
      { id, isDown: down[id] ?? false },
    );
  const ports = {
    ...library.ports,
    catalogues: { wikidata: from('wikidata'), tvmaze: from('tvmaze') },
  };
  const add = (input: Partial<AddFromCatalogues> = {}, key?: string) =>
    addFromCatalogues(
      ports,
      addFromCataloguesSchema.parse({ kind: 'series', records: both, ...input }),
      { ...owner, key },
      signal,
    );
  return { ...library, add };
}

test('adds one complete title in one write, which one undo removes', async () => {
  const { add, changes, entry, undoWrite } = setUp();

  const { title, writeId, notSaved } = acceptedIn(await add());

  expect(title).toMatchObject({
    kind: 'series',
    // Wikidata is believed first, and TVmaze where that knows nothing.
    name: 'Lantern Bay',
    originalName: 'Baie des Lanternes',
    alternativeNames: ['The Bay', 'Lantern Bay (FR)'],
    year: 1987,
    endYear: 1990,
    runtimeMinutes: 50,
    overview: 'A street by the sea.',
    imageRef: 'https://static.tvmaze.com/one.jpg',
    genres: ['drama'],
    source: 'wikidata+tvmaze',
    sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
  });
  expect(title?.externalIds.map(({ provider }) => provider)).toEqual([
    'imdb',
    'tvmaze',
    'wikidata',
  ]);
  expect(notSaved).toEqual([]);
  expect(await changes()).toHaveLength(1);
  expect(await entry(title?.id ?? '')).toMatchObject({ title, stub: null });

  expect(codesIn(await undoWrite(writeId))).toEqual(['saved']);
  expect(await entry(title?.id ?? '')).toBeNull();
});

test('a request sent again with its key adds nothing', async () => {
  const { add, changes } = setUp();
  const first = await add({}, 'one');

  expect(await add({}, 'one')).toEqual({ ...first, isRepeat: true });
  expect(await changes()).toHaveLength(1);
});

describe('what one catalogue cannot give', () => {
  test('is left out and named if it is down', async () => {
    const { add } = setUp({ down: { tvmaze: true } });

    expect(acceptedIn(await add())).toMatchObject({
      notSaved: ['tvmaze'],
      title: { name: 'Lantern Bay', source: 'wikidata', overview: null },
    });
  });

  test.each([
    ['has no such record', { externalId: '900009' }],
    ['means another title', { externalIds: [{ provider: 'imdb', externalId: 'tt9900002' }] }],
    ['has a film there', { kind: 'film' as const }],
  ])('is left out and named if it %s', async (_case, values) => {
    const { add } = setUp({ records: [base, { ...show, ...values }] });

    expect(acceptedIn(await add())).toMatchObject({
      notSaved: ['tvmaze'],
      title: { source: 'wikidata' },
    });
  });

  test.each([
    ['none answers', { down: { wikidata: true, tvmaze: true } }, 'catalogue_failed'],
    [
      'one is down and the other has no such record',
      { records: [], down: { tvmaze: true } },
      'catalogue_failed',
    ],
    ['none has such a record', { records: [] }, 'record_not_found'],
    [
      'they give what no title can hold',
      { records: [{ ...base, year: 1e20 }] },
      'catalogue_failed',
    ],
  ])('is all there is when %s, and nothing is written', async (_case, options, code) => {
    const { add, changes } = setUp(options);

    expect(codesIn(await add())).toEqual([code]);
    expect(await changes()).toEqual([]);
  });
});

describe('a title that the library may have', () => {
  test('is refused by name, unless it is said to be different', async () => {
    const { add, addTitle } = setUp();
    const typed = await addTitle({ kind: 'series', name: 'lantern bay' });

    expect(refusedIn(await add())).toMatchObject({
      code: 'title_exists',
      current: [{ entity: 'title', record: typed }],
    });
    expect(codesIn(await add({ isDifferent: true }))).toEqual(['saved']);
  });

  test('is refused by its record, whatever is said', async () => {
    const { add } = setUp();
    const { title } = acceptedIn(await add());

    expect(refusedIn(await add({ isDifferent: true }))).toMatchObject({
      code: 'held_by_another',
      current: [{ entity: 'title', record: title }],
    });
  });
});

test.for([
  { records: [] },
  { records: [both[0], both[0]] },
  { records: [{ provider: 'tmdb', externalId: '1' }] },
  { name: 'Lantern Bay' },
])('a request is refused with %j', (fields) => {
  expect(
    addFromCataloguesSchema.safeParse({ kind: 'series', records: both, ...fields }).success,
  ).toBe(false);
});
