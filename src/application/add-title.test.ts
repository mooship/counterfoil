import { beforeEach, expect, test } from 'vitest';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

test('a title is added with what the owner said, and nothing made up', async () => {
  const { title } = acceptedIn(await library.add({ kind: 'film', name: ' Lantern Bay ' }));

  expect(title).toMatchObject({
    kind: 'film',
    name: 'Lantern Bay',
    year: null,
    genres: [],
    externalIds: [],
    source: 'manual',
  });
  expect(await library.entry(title?.id ?? '')).toMatchObject({ title, stub: null });
});

test('a title that may be there already is refused with the ones it may be', async () => {
  const dated = await library.addTitle({ name: 'Shōgun', year: 1980, kind: 'series' });
  const undated = await library.addTitle({ name: 'Another', alternativeNames: ['Shogun'] });
  const codeFor = async (fields: object) =>
    codesIn(await library.add({ kind: 'series', name: 'shogun', ...fields }))[0];

  const refused = refusedIn(await library.add({ kind: 'series', name: 'shogun' }));
  expect(refused).toMatchObject({ code: 'title_exists', current: [{ record: dated }] });
  expect(await codeFor({ year: 1980 })).toBe('title_exists');

  // The same name with another year or of another kind is another title.
  expect(await codeFor({ year: 2024 })).toBe('saved');
  expect(refusedIn(await library.add({ kind: 'film', name: 'shogun', year: 2024 }))).toMatchObject({
    current: [{ record: undated }],
  });
  expect(await codeFor({ year: 1980, isDifferent: true })).toBe('saved');
});

test('a name with no letters or digits is matched exactly', async () => {
  const plus = await library.addTitle({ name: '+' });
  await library.addTitle({ name: '+ +' });

  const refused = refusedIn(await library.add({ kind: 'film', name: ' + ' }));

  expect(refused.current).toEqual([{ entity: 'title', record: plus }]);
  expect(codesIn(await library.add({ kind: 'film', name: '-' }))).toEqual(['saved']);
});

test('only a few of the titles with the same name are given', async () => {
  for (let count = 0; count < 7; count += 1) await library.addTitle({ name: 'Dark' });

  expect(refusedIn(await library.add({ kind: 'film', name: 'Dark' })).current).toHaveLength(5);
});
