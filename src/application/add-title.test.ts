import { beforeEach, expect, test } from 'vitest';
import { statusSchema } from '#domain/status.ts';
import { acceptedIn, codesIn, createTestLibrary, owner, refusedIn } from './in-memory/use-cases.ts';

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

test.for(statusSchema.options.flatMap((status) => [['film', status] as const, ['series', status]]))(
  'a %s may be added as %s, with no viewing, rating or reaction made up',
  async ([kind, status]) => {
    const { title, stub, records } = acceptedIn(
      await library.add({ kind, name: 'Lantern Bay', status }),
    );

    expect(records).toHaveLength(2);
    expect(stub).toMatchObject({ titleId: title?.id, status, rating: null, reaction: null });
    expect(await library.entry(title?.id ?? '')).toMatchObject({ stub, viewings: [] });
  },
);

test('a title added to the watchlist goes last on it, and one with another status has no place', async () => {
  const placeOf = async (name: string, status: string) =>
    acceptedIn(await library.add({ kind: 'film', name, status })).stub?.watchlistPosition;
  const first = await placeOf('Lantern Bay', 'want');
  library.wait(1);

  expect(await placeOf('Paper Silo', 'want')).toBeGreaterThan(first ?? Number.POSITIVE_INFINITY);
  expect(await placeOf('Tin Meadow', 'watched')).toBeNull();
});

test('a title and its status are one write, which one undo removes', async () => {
  const { title, writeId } = acceptedIn(
    await library.add({ kind: 'film', name: 'Lantern Bay', status: 'want' }),
  );

  expect((await library.changes()).map(({ entity }) => entity).sort()).toEqual(['stub', 'title']);
  expect(codesIn(await library.undoWrite(writeId))).toEqual(['saved']);
  expect(await library.entry(title?.id ?? '')).toBeNull();
});

test('the same key with another status writes nothing', async () => {
  const add = (status?: string) =>
    library.add(
      { kind: 'film', name: 'Lantern Bay', ...(status && { status }) },
      { ...owner, key: 'one' },
    );
  await add('want');

  expect(await add('watched')).toEqual({ ok: false, code: 'key_reused' });
  expect(await add()).toEqual({ ok: false, code: 'key_reused' });
  expect(await add('want')).toMatchObject({ isRepeat: true });
  expect(await library.changes()).toHaveLength(2);
});

test('a title that is there keeps its status, and the refusal shows it', async () => {
  const { id } = await library.addTitle({ name: 'Lantern Bay' });
  acceptedIn(await library.update([{ titleId: id, status: 'dropped' }]));
  const before = await library.entry(id);
  const count = (await library.changes()).length;

  const refused = refusedIn(
    await library.add({ kind: 'film', name: 'Lantern Bay', status: 'want' }),
  );

  expect(refused).toMatchObject({
    code: 'title_exists',
    current: [{ record: before?.title }, { record: before?.stub }],
  });
  expect(await library.entry(id)).toEqual(before);
  expect(await library.changes()).toHaveLength(count);
});

test('a title that is there with no stub is given none', async () => {
  const { id } = await library.addTitle({ name: 'Lantern Bay' });

  const refused = refusedIn(
    await library.add({ kind: 'film', name: 'Lantern Bay', status: 'want' }),
  );

  expect(refused.current).toHaveLength(1);
  expect((await library.entry(id))?.stub).toBeNull();
});
