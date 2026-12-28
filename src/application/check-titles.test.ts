import { beforeEach, expect, test } from 'vitest';
import { checkTitlesSchema } from '#domain/check-titles.ts';
import { acceptedIn, createTestLibrary } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

const add = async (name: string, year: number | null, fields: object = {}) =>
  (await library.addTitle({ name, year, ...fields })).id;

async function checkOne(item: object) {
  const [result] = await library.check([item]);
  if (!result) throw new Error('There is no result');
  return result;
}

const unmarked = { isSeen: false, isDropped: false, isWatchlisted: false, isDismissed: false };

test('a title with no history is found, with nothing said of it', async () => {
  const id = await add('Lantern Bay', 2001, { runtimeMinutes: 90 });

  expect(await checkOne({ titleId: id })).toEqual({
    outcome: 'found',
    title: {
      titleId: id,
      kind: 'film',
      name: 'Lantern Bay',
      year: 2001,
      runtimeMinutes: 90,
      ...unmarked,
      status: null,
      rating: null,
      reasons: [],
      seasonsWatched: [],
      lastWatchedOn: null,
      openSuggestionId: null,
      answer: null,
    },
  });
});

test('an empty library, and an ID that is not there, are unknown', async () => {
  const unknown = { outcome: 'unknown', sameName: [], total: 0 };

  expect(await library.check([{ titleId: library.newId() }, { name: 'Dark', year: 2017 }])).toEqual(
    [unknown, unknown],
  );
});

test('a series dropped after two seasons is seen and dropped, and may be turned down too', async () => {
  const id = await add('Orchard Street', 2019, { kind: 'series' });
  const { suggestion } = acceptedIn(await library.suggest([{ titleId: id, reason: 'Slow' }]));
  await library.resolve([
    { suggestionId: suggestion?.id, outcome: 'dismissed', reason: 'Too long' },
  ]);
  await library.log([
    { titleId: id, seasonNumber: 2, watchedOn: '2021-01-01', datePrecision: 'day' },
    { titleId: id, seasonNumber: 1, watchedOn: '2020-01-01', datePrecision: 'day' },
    { titleId: id, seasonNumber: 2, isRewatch: true, resultingStatus: 'dropped' },
  ]);

  expect(await checkOne({ titleId: id })).toMatchObject({
    title: {
      isSeen: true,
      isDropped: true,
      isWatchlisted: false,
      isDismissed: true,
      status: 'dropped',
      seasonsWatched: [1, 2],
      lastWatchedOn: '2021-01-01',
      answer: { suggestionId: suggestion?.id, outcome: 'dismissed', reason: 'Too long' },
    },
  });
});

test.each([
  ['want', { isSeen: false, isWatchlisted: true }],
  ['watching', { isSeen: true, isWatchlisted: false }],
  ['paused', { isSeen: true, isDropped: false }],
  ['watched', { isSeen: true, isDropped: false }],
])('a stub that is %s says so', async (status, marks) => {
  const id = await add('Dark', 2017);
  await library.update([{ titleId: id, status, rating: 6 }]);

  expect(await checkOne({ titleId: id })).toMatchObject({ title: { status, rating: 6, ...marks } });
});

test('an open suggestion is named, and one already seen counts as seen', async () => {
  const [open, seen] = [await add('Open', 2001), await add('Seen', 2001)];
  const recorded = await library.suggest([
    { titleId: open, reason: 'Slow' },
    { titleId: seen, reason: 'Slow' },
  ]);
  await library.resolve([
    { suggestionId: acceptedIn(recorded, 1).suggestion?.id, outcome: 'already_seen' },
  ]);

  expect(await library.check([{ titleId: open }, { titleId: seen }])).toMatchObject([
    { title: { openSuggestionId: acceptedIn(recorded).suggestion?.id, ...unmarked } },
    { title: { openSuggestionId: null, isSeen: true, answer: { outcome: 'already_seen' } } },
  ]);
});

test('a name and year find the one title that fits both, whatever its accents and case', async () => {
  const old = await add('Shōgun', 1980, { kind: 'series', endYear: 1980 });
  const remake = await add('Shōgun', 2024, { kind: 'series' });

  expect(await checkOne({ name: 'SHOGUN', year: 2024 })).toMatchObject({
    outcome: 'found',
    title: { titleId: remake },
  });
  expect(await checkOne({ name: 'shogun', year: 1980 })).toMatchObject({
    title: { titleId: old },
  });
});

test('a remake of another year is unknown, and the older one is shown beside it', async () => {
  const old = await add('The Long Field', 1984);

  expect(await checkOne({ name: 'The Long Field', year: 2024 })).toMatchObject({
    outcome: 'unknown',
    sameName: [{ titleId: old, year: 1984 }],
  });
});

test.each([
  ['a year that is one off', 2002],
  ['a year that is one off the other way', 2000],
])('%s is never taken as a match', async (_case, year) => {
  const id = await add('Dark', 2001);

  expect(await checkOne({ name: 'Dark', year })).toMatchObject({
    outcome: 'ambiguous',
    candidates: [{ titleId: id }],
    total: 1,
  });
});

test('a title with no year, or a later year of a series, is only a candidate', async () => {
  await add('Dark', null);
  await add('Orchard Street', 2019, { kind: 'series', endYear: 2023 });

  expect(await library.check([{ name: 'Dark', year: 2017 }])).toMatchObject([
    { outcome: 'ambiguous' },
  ]);
  expect(await checkOne({ name: 'Orchard Street', year: 2022 })).toMatchObject({
    outcome: 'ambiguous',
  });
});

test('two that fit are candidates, the closest first, unless the kind settles it', async () => {
  const near = await add('Dark', 2018);
  const exact = await add('Dark', 2017);
  const series = await add('Dark', 2017, { kind: 'series' });

  const both = await checkOne({ name: 'Dark', year: 2017 });
  expect(both).toMatchObject({ outcome: 'ambiguous', total: 3 });
  expect(both.outcome === 'ambiguous' && both.candidates.map(({ titleId }) => titleId)).toEqual([
    exact,
    series,
    near,
  ]);
  expect(await checkOne({ name: 'Dark', year: 2017, kind: 'series' })).toMatchObject({
    outcome: 'found',
    title: { titleId: series },
  });
});

test('candidates are capped, and the total says how many there are', async () => {
  for (let place = 0; place < 7; place += 1) await add('Dark', 2017);

  const result = await checkOne({ name: 'Dark', year: 2017 });

  expect(result).toMatchObject({ outcome: 'ambiguous', total: 7, isCutShort: false });
  expect(result.outcome === 'ambiguous' && result.candidates).toHaveLength(5);
});

test('a name shared by more titles than are compared is never settled', async () => {
  const { matchNames } = library.ports.library;
  await add('Dark', 2017);
  library.ports.library.matchNames = async (names) =>
    (await matchNames(names)).map((match) => ({ ...match, isCutShort: true }));

  expect(await checkOne({ name: 'Dark', year: 2017 })).toMatchObject({
    outcome: 'ambiguous',
    isCutShort: true,
  });
  expect(await checkOne({ name: 'Dark', year: 1950 })).toMatchObject({ outcome: 'ambiguous' });
});

test('25 are answered in order, mixed, in one call', async () => {
  const id = await add('Dark', 2017);
  const items = Array.from({ length: 25 }, (_, place) =>
    place % 2 === 0 ? { titleId: id } : { name: `Nothing ${place}`, year: 2000 },
  );

  const results = await library.check(items);

  expect(results.map(({ outcome }) => outcome)).toEqual(
    items.map((_, place) => (place % 2 === 0 ? 'found' : 'unknown')),
  );
});

test('a batch holds 1 to 25, each an ID or a name with a year', () => {
  const isRead = (titles: unknown[]) => checkTitlesSchema.safeParse({ titles }).success;
  const item = { name: 'Dark', year: 2017 };

  expect(isRead([item, { titleId: library.newId() }])).toBe(true);
  expect(isRead([])).toBe(false);
  expect(isRead(Array.from({ length: 26 }, () => item))).toBe(false);
  expect(isRead([{ name: 'Dark' }])).toBe(false);
  expect(isRead([{ ...item, titleId: library.newId() }])).toBe(false);
});

test('a later year of a running series may be a later season, so it is not unknown', async () => {
  const id = await add('Orchard Street', 2019, { kind: 'series' });

  expect(await checkOne({ name: 'Orchard Street', year: 2023 })).toMatchObject({
    outcome: 'ambiguous',
    candidates: [{ titleId: id }],
  });
  expect(await checkOne({ name: 'Orchard Street', year: 2017 })).toMatchObject({
    outcome: 'unknown',
  });
});
