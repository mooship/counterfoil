import { expect, test } from 'vitest';
import { libraryExportSchema } from './library-export.ts';

const id = (last: number) => `01a2a558-f400-7000-8000-00000000000${last}`;
const written = { createdAt: '2026-12-24T10:00:00.000Z', updatedAt: '2026-12-24T10:00:00.000Z' };

const title = {
  ...written,
  id: id(1),
  kind: 'series',
  name: 'Silt',
  originalName: null,
  alternativeNames: ['Mud'],
  year: 1931,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: null,
  overview: null,
  imageRef: null,
  genres: ['Drama'],
  externalIds: [{ provider: 'invented', externalId: '12' }],
  source: 'invented',
  sourceLicence: null,
  refreshedAt: null,
};
const viewing = {
  ...written,
  id: id(3),
  stubId: id(2),
  seasonNumber: 1,
  completed: true,
  rating: 7,
  reaction: null,
  reasons: ['gripping'],
  watchedOn: '2026-12-01',
  datePrecision: 'day',
};

const file = {
  format: 'counterfoil-library',
  version: 4,
  exportedAt: '2026-12-24T10:00:00.000Z',
  preferences: { timeZone: 'Europe/Berlin' },
  titles: [
    {
      ...title,
      seasons: [{ ...written, number: 1, name: null, episodeCount: 8, premieredOn: null }],
      seasonsFrom: {
        ...written,
        provider: 'invented',
        externalId: '12',
        endYear: null,
        answeredAt: written.updatedAt,
      },
    },
  ],
  stubs: [
    {
      ...written,
      id: id(2),
      titleId: id(1),
      status: 'watched',
      rating: 7,
      reaction: null,
      reasons: ['funny'],
      whereWatched: null,
      colour: null,
      ratedAfterSeason: 1,
      localSeasonDates: [{ season: 1, date: '2027-03-01' }],
      tags: ['dark'],
      watchlistPosition: null,
      version: 1,
    },
  ],
  viewings: [viewing],
  suggestions: [
    { ...written, id: id(4), titleId: id(1), reason: 'Slow', outcome: 'open', outcomeReason: null },
  ],
  tasteRules: [{ ...written, id: id(5), kind: 'avoid', text: 'Gore', active: true }],
  changes: [
    {
      id: id(6),
      actor: 'owner',
      clientId: null,
      clientName: null,
      operation: 'edit',
      createdAt: written.createdAt,
      entity: 'viewing',
      before: { ...viewing, rating: 6 },
      after: viewing,
      writeId: null,
      undoneAt: null,
    },
  ],
};

/** The file with a field that no version has, in each of its objects in turn. */
function withUnknownFields(value: unknown, path = 'file'): [path: string, changed: unknown][] {
  if (typeof value !== 'object' || value === null) return [];
  const inside = Object.entries(value).flatMap(([key, item]) =>
    withUnknownFields(item, `${path}.${key}`).map(([at, changed]): [string, unknown] => [
      at,
      Array.isArray(value)
        ? value.map((other, index) => (String(index) === key ? changed : other))
        : { ...value, [key]: changed },
    ]),
  );
  return Array.isArray(value) ? inside : [[path, { ...value, mood: 'wistful' }], ...inside];
}

// Whoever has to change the file above for this to pass has changed the shape of the export, and
// so has to raise EXPORT_VERSION.
test('a file of this version is read, and has every field that is read', () => {
  const read = libraryExportSchema.parse(file);
  expect(JSON.parse(JSON.stringify(read))).toEqual(file);
});

test.for(withUnknownFields(file))('a field that is not known is refused in %s', ([, changed]) => {
  expect(libraryExportSchema.safeParse(changed).success).toBe(false);
});

test('every kind of record is among those', () => {
  expect(withUnknownFields(file).map(([path]) => path)).toEqual([
    'file',
    'file.preferences',
    'file.titles.0',
    'file.titles.0.externalIds.0',
    'file.titles.0.seasons.0',
    'file.titles.0.seasonsFrom',
    'file.stubs.0',
    'file.stubs.0.localSeasonDates.0',
    'file.viewings.0',
    'file.suggestions.0',
    'file.tasteRules.0',
    'file.changes.0',
    'file.changes.0.before',
    'file.changes.0.after',
  ]);
});

test('a file of version 1 is read, with nothing said of what a rating came after', () => {
  const stubs = file.stubs.map(({ ratedAfterSeason: _, ...stub }) => stub);
  const titles = file.titles.map(({ seasonsFrom, ...title }) => {
    if (!seasonsFrom) return { ...title, seasonsFrom };
    const { answeredAt: _, ...from } = seasonsFrom;
    return { ...title, seasonsFrom: from };
  });

  const read = libraryExportSchema.parse({ ...file, version: 1, titles, stubs });

  expect(read.stubs).toMatchObject([{ ratedAfterSeason: null }]);
  expect(read.titles).toMatchObject([{ seasonsFrom: { answeredAt: null } }]);
});

test('a file of version 2 is read, with no reasons given', () => {
  const stubs = file.stubs.map(({ reasons: _, ...stub }) => stub);
  const viewings = file.viewings.map(({ reasons: _, ...each }) => each);

  const read = libraryExportSchema.parse({ ...file, version: 2, stubs, viewings });

  expect(read.stubs).toMatchObject([{ reasons: [] }]);
  expect(read.viewings).toMatchObject([{ reasons: [] }]);
});

test('a file of version 3 is read, with no local dates of seasons', () => {
  const stubs = file.stubs.map(({ localSeasonDates: _, ...stub }) => stub);

  const read = libraryExportSchema.parse({ ...file, version: 3, stubs });

  expect(read.stubs).toMatchObject([{ localSeasonDates: [] }]);
});

test('a version that is not known is refused, and what is wrong is said', () => {
  const { error } = libraryExportSchema.safeParse({ ...file, version: 5 });
  expect(error?.issues.map(({ path }) => path)).toEqual([['version']]);
});

/** The file with one of its texts, or of what may be a text, replaced: each in turn. */
function withLongTexts(value: unknown, path = 'file'): [path: string, changed: unknown][] {
  if (typeof value === 'string' || value === null) return [[path, 'x'.repeat(50_000)]];
  if (typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) =>
    withLongTexts(item, `${path}.${key}`).map(([at, changed]): [string, unknown] => [
      at,
      Array.isArray(value)
        ? value.map((other, index) => (String(index) === key ? changed : other))
        : { ...value, [key]: changed },
    ]),
  );
}

test.for(withLongTexts(file))('no text is as long as it likes: %s', ([, changed]) => {
  expect(libraryExportSchema.safeParse(changed).success).toBe(false);
});

const [series] = file.titles;
const [stub] = file.stubs;
const [change] = file.changes;
const withTitle = (over: object) => ({ ...file, titles: [{ ...series, ...over }] });
const withChange = (over: object) => ({ ...file, changes: [{ ...change, ...over }] });
const seasonsTo = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ ...series?.seasons[0], number: index + 1 }));
const from = (over: object) => withTitle({ seasonsFrom: { ...series?.seasonsFrom, ...over } });
const stubChange = (version: number, side: string) =>
  withChange({ entity: 'stub', before: stub, after: stub, [side]: { ...stub, version } });

test.for([
  // Twenty times what one answer of the catalogue can bring.
  ['seasons', withTitle({ seasons: seasonsTo(2_000) }), withTitle({ seasons: seasonsTo(2_001) })],
  // The longest that a title can be linked by.
  ['provider', from({ provider: 'p'.repeat(100) }), from({ provider: 'p'.repeat(101) })],
  ['external ID', from({ externalId: '1'.repeat(200) }), from({ externalId: '1'.repeat(201) })],
  // What the database would refuse, but only in the midst of the import.
  ['end year', from({ endYear: 0 }), from({ endYear: -1 })],
  // As long as the document that an app has to have it in.
  [
    'client',
    withChange({ clientId: 'c'.repeat(5_120) }),
    withChange({ clientId: 'c'.repeat(5_121) }),
  ],
  [
    'version',
    { ...file, stubs: [{ ...stub, version: 1_000_000_000 }] },
    { ...file, stubs: [{ ...stub, version: 1_000_000_001 }] },
  ],
  ['version before', stubChange(1_000_000_000, 'before'), stubChange(1_000_000_001, 'before')],
  ['version after', stubChange(1_000_000_000, 'after'), stubChange(1_000_000_001, 'after')],
] as const)('%s has a limit, above what the app stores', ([, most, tooMuch]) => {
  expect(libraryExportSchema.safeParse(most).error).toBeUndefined();
  expect(libraryExportSchema.safeParse(tooMuch).success).toBe(false);
});

test.for(['stubs', 'changes'] as const)(
  'a place on the watchlist too far to count from is refused in %s',
  (list) => {
    const placed = (watchlistPosition: number) => ({ ...file.stubs[0], watchlistPosition });
    const fileWith = (place: number) =>
      list === 'stubs'
        ? { ...file, stubs: [placed(place)] }
        : {
            ...file,
            changes: [{ ...file.changes[0], entity: 'stub', before: placed(place), after: null }],
          };

    expect(libraryExportSchema.safeParse(fileWith(8_500_000_000_000_000)).success).toBe(true);
    expect(libraryExportSchema.safeParse(fileWith(Number.MAX_SAFE_INTEGER)).success).toBe(false);
    expect(libraryExportSchema.safeParse(fileWith(-Number.MAX_SAFE_INTEGER)).success).toBe(false);
  },
);
