import { afterAll, beforeAll, expect, test } from 'vitest';
import { createD1DatabaseProbe } from '#infrastructure/d1/database-probe.ts';
import { openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

test('asks the database for a constant, and reads and writes no table', async () => {
  const { d1, ran } = watch(local.d1);

  await createD1DatabaseProbe(d1).ping();

  expect(ran).toEqual([{ sql: 'SELECT 1', values: [] }]);
});

test('fails when the database does', async () => {
  const watched = watch(local.d1);
  watched.failWith(new Error('D1_ERROR'));

  await expect(createD1DatabaseProbe(watched.d1).ping()).rejects.toThrow('D1_ERROR');
});
