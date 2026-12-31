import { expect, test } from 'vitest';
import { createInMemoryCopy } from '../in-memory/library-copy.ts';
import { createInMemoryPreferences } from '../in-memory/preferences.ts';
import type { ViewingLine } from '../ports/library-copy.ts';
import { type ExportPlace, readExportPart } from './read-part.ts';

const now = new Date('2026-12-24T10:00:00.000Z');
const lists = {
  titles: [{ id: 'silt' }, { id: 'lighthouse' }],
  stubs: [{ id: 'stub' }],
  changes: [{ id: 'first' }, { id: 'second' }, { id: 'third' }],
};
const viewing: ViewingLine = {
  title: '=Silt',
  kind: 'series',
  year: 2023,
  season: 2,
  watchedOn: '2024-03',
  datePrecision: 'month',
  completed: true,
  rating: 8,
  reaction: 'Slow, and worth it',
  reasons: ['gripping', 'too_slow'],
  whereWatched: null,
  titleRating: 9,
  titleReaction: null,
  titleReasons: [],
  tags: ['sea', 'slow'],
};

const portsOf = (copy: ReturnType<typeof createInMemoryCopy>['copy']) => ({
  copy,
  preferences: createInMemoryPreferences(),
  now: () => now,
});

async function readAll(kind: 'library' | 'viewings', partBytes: number, copy = open().copy) {
  const texts: string[] = [];
  let from: ExportPlace | undefined;
  do {
    const part = await readExportPart(portsOf(copy), kind, from, partBytes);
    if (part === 'library_changed') throw new Error(part);
    texts.push(part.text);
    from = part.next ?? undefined;
  } while (from);
  return texts;
}

const open = () => createInMemoryCopy(lists, [viewing, { ...viewing, completed: false, tags: [] }]);

test('a small library is one part', async () => {
  const texts = await readAll('library', 1_000);

  expect(texts).toHaveLength(1);
  expect(JSON.parse(texts.join(''))).toEqual({
    format: 'counterfoil-library',
    version: 4,
    exportedAt: now.toISOString(),
    preferences: null,
    titles: lists.titles,
    stubs: lists.stubs,
    viewings: [],
    suggestions: [],
    tasteRules: [],
    changes: lists.changes,
  });
});

test.for(['library', 'viewings'] as const)(
  'however small its parts are, they make the same %s file',
  async (kind) => {
    const [whole] = await readAll(kind, 10_000);
    for (const bytes of [1, 20, 30, 45]) {
      const texts = await readAll(kind, bytes);
      expect(texts.length).toBeGreaterThan(1);
      expect(texts.join('')).toBe(whole);
    }
  },
);

test('an empty library makes a whole file too', async () => {
  const { copy } = createInMemoryCopy();
  expect(JSON.parse((await readAll('library', 1, copy)).join(''))).toMatchObject({ titles: [] });
  expect((await readAll('viewings', 1, copy)).join('')).toMatch(/^\uFEFF"Title",.*"Tags"\r\n$/);
});

test('viewings are a table with a heading, a line each, and no formula', async () => {
  expect((await readAll('viewings', 10_000)).join('').split('\r\n')).toEqual([
    '\uFEFF"Title","Kind","Year","Season","Watched on","Date precision","Finished","Rating",' +
      '"Reaction","Reasons","Where watched","Title rating","Title reaction","Title reasons","Tags"',
    '"\'=Silt","series",2023,2,"2024-03","month","yes",8,"Slow, and worth it","gripping; too_slow",,9,,,"sea; slow"',
    '"\'=Silt","series",2023,2,"2024-03","month","no",8,"Slow, and worth it","gripping; too_slow",,9,,,',
    '',
  ]);
});

test('a change between two parts is noticed before the file is whole', async () => {
  const { copy, change } = open();
  const first = await readExportPart(portsOf(copy), 'library', undefined, 1);
  if (first === 'library_changed' || !first.next) throw new Error('There is one part');
  change();

  expect(await readExportPart(portsOf(copy), 'library', first.next, 10_000)).toBe(
    'library_changed',
  );
});
