import { beforeEach, expect, test } from 'vitest';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;
let titleId: string;

beforeEach(async () => {
  library = createTestLibrary();
  titleId = (await library.addTitle()).id;
});

const everything = {
  status: 'watched',
  rating: 7,
  reaction: 'Slow',
  whereWatched: 'Cinema',
  tags: ['cosy'],
};

test('what is left out stays as it is, and null clears', async () => {
  await library.update([{ titleId, ...everything }]);

  const kept = acceptedIn(await library.update([{ titleId, rating: 9 }]));
  expect(kept.stub).toMatchObject({ ...everything, rating: 9, version: 2 });

  const cleared = acceptedIn(
    await library.update([
      { titleId, rating: null, reaction: null, whereWatched: null, tags: null },
    ]),
  );
  expect(cleared.stub).toMatchObject({
    status: 'watched',
    rating: null,
    reaction: null,
    whereWatched: null,
    tags: [],
  });
});

test('a title without a stub gets one only with a status', async () => {
  const refused = await library.update([{ titleId, rating: 8 }]);
  expect(codesIn(refused)).toEqual(['status_needed']);
  expect((await library.entry(titleId))?.stub).toBeNull();

  const made = await library.update([
    { titleId, status: 'want' },
    { titleId, reaction: 'Everyone says so' },
  ]);
  expect(codesIn(made)).toEqual(['saved', 'saved']);
  expect(acceptedIn(made).stub).toMatchObject({
    status: 'want',
    reaction: 'Everyone says so',
    version: 1,
  });
});

test('a stale version is refused with the current stub, and only that item', async () => {
  const seen = acceptedIn(await library.update([{ titleId, status: 'want' }])).stub;
  const newer = acceptedIn(await library.log([{ titleId }])).stub;

  const result = await library.update([
    { titleId, version: seen?.version, rating: 2 },
    { titleId, version: newer?.version, reaction: 'Slow' },
  ]);

  expect(refusedIn(result)).toMatchObject({
    code: 'conflict',
    current: [{ entity: 'stub', record: newer }],
  });
  expect(acceptedIn(result, 1).stub).toMatchObject({ rating: null, reaction: 'Slow' });
});

test('a version of a stub that is not there is stale', async () => {
  const result = await library.update([{ titleId, version: 1, status: 'want' }]);

  expect(refusedIn(result)).toMatchObject({ code: 'conflict', current: [{ entity: 'title' }] });
});

test('an update that changes nothing writes nothing', async () => {
  const first = acceptedIn(await library.update([{ titleId, ...everything }]));
  const before = await library.changes();

  const again = acceptedIn(await library.update([{ titleId, ...everything }]));

  expect(again).toMatchObject({ outcome: 'unchanged', writeId: null, stub: first.stub });
  expect(await library.changes()).toEqual(before);
});

test('an unknown title is refused', async () => {
  const result = await library.update([{ titleId: library.newId(), rating: 8 }]);

  expect(codesIn(result)).toEqual(['title_not_found']);
});
