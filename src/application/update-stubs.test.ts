import { beforeEach, expect, test } from 'vitest';
import type { Stub } from '#domain/stub.ts';
import { acceptedIn, codesIn, createTestLibrary, owner, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;
let titleId: string;

beforeEach(async () => {
  library = createTestLibrary();
  titleId = (await library.addTitle()).id;
});

const versionOf = (stub: Stub | undefined) => stub && { id: stub.id, version: stub.version };

const everything = {
  status: 'watched',
  rating: 7,
  reaction: 'Slow',
  whereWatched: 'Cinema',
  tags: ['cosy'],
};

test('what is left out stays as it is, and null clears', async () => {
  await library.update([{ titleId, ...everything }]);

  const kept = acceptedIn(await library.update([{ titleId, rating: 9 }], owner));
  expect(kept.stub).toMatchObject({ ...everything, rating: 9, version: 2 });

  const cleared = acceptedIn(
    await library.update(
      [{ titleId, rating: null, reaction: null, whereWatched: null, tags: null }],
      owner,
    ),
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
    { titleId, seen: versionOf(seen), rating: 2 },
    { titleId, seen: versionOf(newer), reaction: 'Slow' },
  ]);

  // The version it is told of must be one that it can send next.
  const { stub } = acceptedIn(result, 1);
  expect(stub).toMatchObject({ rating: null, reaction: 'Slow', version: 3 });
  expect(refusedIn(result)).toMatchObject({
    code: 'conflict',
    current: [{ entity: 'stub', record: stub }],
  });
});

test('a version of a stub that is not there is stale', async () => {
  const result = await library.update([
    { titleId, seen: { id: library.newId(), version: 1 }, status: 'want' },
  ]);

  expect(refusedIn(result)).toMatchObject({ code: 'conflict', current: [] });
});

test('having seen no stub is stale once there is one, and holds while there is none', async () => {
  const [first, second] = [
    await library.update([{ titleId, seen: null, status: 'want' }]),
    await library.update([{ titleId, seen: null, status: 'paused' }]),
  ];

  const { stub } = acceptedIn(first);
  expect(stub).toMatchObject({ status: 'want', version: 1 });
  expect(refusedIn(second)).toMatchObject({
    code: 'conflict',
    current: [{ entity: 'stub', record: stub }],
  });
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

test('a version of an earlier stub is stale, even if the number is the same', async () => {
  const first = acceptedIn(await library.update([{ titleId, status: 'want' }])).stub;
  const [change] = await library.changes();
  await library.undo(change?.id ?? '');
  const second = acceptedIn(await library.update([{ titleId, status: 'watching' }])).stub;
  expect(second?.version).toBe(first?.version);

  const result = await library.update([{ titleId, seen: versionOf(first), rating: 2 }]);

  expect(refusedIn(result)).toMatchObject({ code: 'conflict', current: [{ record: second }] });
});

test.each([
  ['rating', { rating: 2 }],
  ['reaction', { reaction: null }],
  ['place', { whereWatched: 'At home' }],
  ['tags', { tags: ['rainy'] }],
])('an assistant that has not seen the stub cannot replace its %s', async (_what, fields) => {
  const { stub } = acceptedIn(await library.update([{ titleId, ...everything }]));

  const refused = refusedIn(await library.update([{ titleId, ...fields }]));
  expect(refused).toMatchObject({ code: 'conflict', current: [{ record: stub }] });

  const seen = versionOf(stub);
  expect(codesIn(await library.update([{ titleId, seen, ...fields }]))).toEqual(['saved']);
});

test('an assistant may move the status and fill what is empty without having seen the stub', async () => {
  await library.update([{ titleId, status: 'want', rating: 7 }]);

  const filled = { titleId, status: 'watched', reaction: 'Slow', tags: ['cosy'], rating: 7 };
  expect(codesIn(await library.update([filled]))).toEqual(['saved']);
});

test('one request may correct in a later item what an earlier one filled', async () => {
  const made = await library.update([
    { titleId, status: 'want', rating: 7 },
    { titleId, rating: 8 },
  ]);

  expect(codesIn(made)).toEqual(['saved', 'saved']);
  expect(acceptedIn(made).stub).toMatchObject({ rating: 8 });
});
