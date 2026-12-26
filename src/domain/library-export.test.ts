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
  watchedOn: '2026-12-01',
  datePrecision: 'day',
};

const file = {
  format: 'counterfoil-library',
  version: 1,
  exportedAt: '2026-12-24T10:00:00.000Z',
  preferences: { timeZone: 'Europe/Berlin' },
  titles: [
    {
      ...title,
      seasons: [{ ...written, number: 1, name: null, episodeCount: 8, premieredOn: null }],
      seasonsFrom: { ...written, provider: 'invented', externalId: '12', endYear: null },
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
      whereWatched: null,
      colour: null,
      tags: ['dark'],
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
    'file.viewings.0',
    'file.suggestions.0',
    'file.tasteRules.0',
    'file.changes.0',
    'file.changes.0.before',
    'file.changes.0.after',
  ]);
});

test('a version that is not known is refused, and what is wrong is said', () => {
  const { error } = libraryExportSchema.safeParse({ ...file, version: 2 });
  expect(error?.issues.map(({ path }) => path)).toEqual([['version']]);
});
