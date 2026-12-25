import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import { readTimeZone } from '#application/preferences.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

beforeEach(() => local.empty());

test.for([
  ['memory', () => createInMemoryStorage(createTestIds())],
  ['D1', () => createD1Storage(local.d1)],
] as const)('in %s, the last time zone that was chosen is kept', async ([, open]) => {
  const { preferences } = open();
  expect(await preferences.read()).toBeNull();

  await preferences.save({ timeZone: 'Europe/London' }, new Date(1));
  await preferences.save({ timeZone: 'Europe/Helsinki' }, new Date(2));

  expect(await preferences.read()).toEqual({ timeZone: 'Europe/Helsinki' });
});

test('there is one row, which says when it was first and last written', async () => {
  const { preferences } = createD1Storage(local.d1);
  await preferences.save({ timeZone: 'Europe/London' }, new Date(1));
  await preferences.save({ timeZone: 'Europe/Helsinki' }, new Date(2));

  const { results } = await local.d1.prepare('SELECT * FROM preferences').all();

  expect(results).toEqual([
    { id: 'owner', time_zone: 'Europe/Helsinki', created_at: 1, updated_at: 2 },
  ]);
  await expect(
    local.d1
      .prepare("INSERT INTO preferences (id, created_at, updated_at) VALUES ('other', 1, 1)")
      .run(),
  ).rejects.toThrow(/CHECK/);
});

test.for([null, 'Middle/Earth'])('a stored %s leaves it to the environment', async (stored) => {
  await local.d1
    .prepare(
      "INSERT INTO preferences (id, time_zone, created_at, updated_at) VALUES ('owner', ?, 1, 1)",
    )
    .bind(stored)
    .run();

  const { preferences } = createD1Storage(local.d1);

  expect(await readTimeZone({ preferences, configuredTimeZone: 'Asia/Tokyo' })).toBe('Asia/Tokyo');
});
