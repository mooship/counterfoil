import { afterAll, beforeAll, expect, test } from 'vitest';
import { deletedTables, keptTables } from '#infrastructure/d1/library-deletion.ts';
import { backedUp } from '../deploy/backup.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from './history.ts';
import { tablesIn } from './library.ts';

/*
 * Here and not among the database tests of a deployment, which run those of the live version on
 * the tables of the next, where a new one would not be in either list.
 */

let local: Awaited<ReturnType<typeof openLocalDatabases<'DB'>>>;

beforeAll(async () => {
  local = await openLocalDatabases(['DB']);
  await local.databases.DB.migrate(readMigrations('migrations'));
}, 30_000);
afterAll(() => local.close());

test('every table is either removed with everything or kept on purpose', async () => {
  const present = await tablesIn(local.databases.DB.d1);
  const known = [...deletedTables, ...keptTables];

  expect(known.toSorted()).toEqual(present.toSorted());
  expect(new Set(known).size).toBe(known.length);
  // What a backup holds is what goes.
  expect(backedUp.filter((table) => !deletedTables.includes(table))).toEqual([]);
});
