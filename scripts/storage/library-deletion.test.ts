import { readFileSync } from 'node:fs';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ImportAbout } from '#application/ports/library-import.ts';
import { createD1LibraryDeletion } from '#infrastructure/d1/library-deletion.ts';
import { createD1LibraryImport } from '#infrastructure/d1/library-import.ts';
import { backedUp } from '../deploy/backup.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';
import { applySql, tablesIn } from '../migrations/library.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, createTestIds } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

const names = ['SEEDED', 'REFUSED', 'BROKEN', 'LARGE', 'LATE'] as const;
let local: Awaited<ReturnType<typeof openLocalDatabases<(typeof names)[number]>>>;

beforeAll(async () => {
  local = await openLocalDatabases(names);
  for (const name of names) await local.databases[name].migrate(readMigrations('migrations'));
}, 30_000);
afterAll(() => local.close());

const now = new Date();
const mine = { sessionId: 'mine', now };
const kept = [
  'passkeys',
  'used_challenges',
  'used_setup_tokens',
  'setup_reopenings',
  'recent_registrations',
  'backup_records',
];

/** A row in every table, and a session that is still open. */
async function seeded(name: (typeof names)[number]): Promise<D1Database> {
  const { d1 } = local.databases[name];
  await applySql(d1, readFileSync('scripts/migrations/seed.sql', 'utf8'));
  await d1
    .prepare("INSERT INTO sessions VALUES ('mine', 'mine', 'passkey-1', ?, 1, 1)")
    .bind(now.getTime() + 60_000)
    .run();
  return d1;
}

async function everything(d1: D1Database) {
  const rows = async (sql: string) => (await d1.prepare(sql).all()).results;
  const tables = await tablesIn(d1);
  return {
    schema: await rows('SELECT type, name, sql FROM sqlite_master ORDER BY type, name'),
    rows: Object.fromEntries(
      await Promise.all(
        tables.map(async (table) => [table, await rows(`SELECT * FROM "${table}"`)] as const),
      ),
    ),
    found: await rows("SELECT rowid FROM title_search WHERE title_search MATCH 'a* OR o* OR p*'"),
  };
}

test('one step removes the library, its history, apps and every session, and keeps the rest', async () => {
  const d1 = await seeded('SEEDED');
  const before = await everything(d1);
  for (const table of backedUp) expect(before.rows[table], table).not.toEqual([]);
  expect(before.found).not.toEqual([]);

  const started = Date.now();
  expect(await createD1LibraryDeletion(d1).deleteEverything('gone', mine)).toBe(true);

  const after = await everything(d1);
  for (const table of await tablesIn(d1)) {
    if (table === 'deletions') continue;
    expect(after.rows[table], table).toEqual(kept.includes(table) ? before.rows[table] : []);
  }
  expect(after.found).toEqual([]);
  // The words are gone from the index itself, and not only marked as gone in it: what is
  // left of an index with nothing in it is its totals and its structure.
  const index = 'SELECT id FROM title_search_data';
  expect((await d1.prepare(index).all()).results).toEqual([{ id: 1 }, { id: 10 }]);

  // Every trigger is there as it was, and the history is append-only again.
  expect(after.schema).toEqual(before.schema);
  await d1
    .prepare(
      "INSERT INTO changes (id, actor, operation, entity, entity_id, created_at) VALUES ('c', 'owner', 'a', 'b', 'c', 1)",
    )
    .run();
  await expect(d1.prepare('DELETE FROM changes').run()).rejects.toThrow(/append-only/);

  // With the time of the database's own clock, which backups are compared with.
  const deletions = await d1.prepare('SELECT id, deleted_at FROM deletions').all();
  expect(deletions.results).toContainEqual({ id: 'gone', deleted_at: expect.any(Number) });
  const at = await d1
    .prepare("SELECT deleted_at FROM deletions WHERE id = 'gone'")
    .first<number>('deleted_at');
  expect(Number.isInteger(at)).toBe(true);
  expect(Math.abs(Number(at) - started)).toBeLessThan(60_000);
  // Each deletion has a row of its own.
  expect(deletions.results).toHaveLength(2);
});

test('nothing is removed or recorded if the session has ended meanwhile', async () => {
  const d1 = await seeded('REFUSED');
  const before = await everything(d1);
  const deletion = createD1LibraryDeletion(d1);

  for (const by of [
    { sessionId: 'another', now },
    { sessionId: 'mine', now: new Date(now.getTime() + 120_000) },
  ]) {
    expect(await deletion.deleteEverything('gone', by)).toBe(false);
  }

  expect(await everything(d1)).toEqual(before);
});

test('when a later step fails, every row, session and trigger is still there', async () => {
  const d1 = await seeded('BROKEN');
  await d1
    .prepare(
      "CREATE TRIGGER fails BEFORE DELETE ON connected_apps BEGIN SELECT RAISE(ABORT, 'private words'); END",
    )
    .run();
  const before = await everything(d1);

  await expect(createD1LibraryDeletion(d1).deleteEverything('gone', mine)).rejects.toThrow(
    /^The database failed in deleteEverything/,
  );

  expect(await everything(d1)).toEqual(before);
});

test('a large library goes in one step, with fewer queries than a request may make', async () => {
  const d1 = await seeded('LARGE');
  const make = createExamples();
  const writes = Array.from({ length: 2000 }, (_, place) => {
    const title = make.title({ name: `Title ${place}`, genres: [`Genre ${place % 10}`] });
    const stub = make.stub(title, { tags: [`tag ${place % 7}`], reaction: `Reaction ${place}` });
    const viewings = Array.from({ length: place % 4 }, () =>
      make.viewing(stub, '2024-05-06', { reaction: 'Again' }),
    );
    const suggestions = [make.suggestion(title)];
    return make.creation({ title, stub, viewings, suggestions, tasteRules: [make.tasteRule()] });
  });
  const { library } = createD1Storage(d1);
  for (let start = 0; start < writes.length; start += 250) {
    await saveAll(library, writes.slice(start, start + 250));
  }
  const watched = watch(d1);

  expect(await createD1LibraryDeletion(watched.d1).deleteEverything('gone', mine)).toBe(true);

  // Each step of a batch counts, and the request has read the session and passkey before.
  expect(watched.ran.length).toBeLessThan(40);
  for (const table of backedUp) {
    expect(await d1.prepare(`SELECT count(*) AS n FROM ${table}`).first('n'), table).toBe(0);
  }
  const found = "SELECT count(*) AS n FROM title_search WHERE title_search MATCH 'title'";
  expect(await d1.prepare(found).first('n')).toBe(0);
}, 60_000);

/** A save, as a request that began at `begunAt` makes it. */
function lateSave(d1: D1Database, begunAt: Date, key?: string) {
  const make = createExamples();
  const title = make.title({ name: 'Too late', genres: ['Late'] });
  const stub = make.stub(title, { tags: ['late'] });
  const writes = [make.creation({ title, stub, tasteRules: [make.tasteRule()] })];
  const request = key
    ? {
        key,
        requestHash: 'hash',
        reply: '[]',
        createdAt: begunAt,
        expiresAt: new Date(begunAt.getTime() + 60_000),
      }
    : undefined;
  return createD1Storage(d1).library.save(writes, request, begunAt);
}

test('what a request that began before a deletion writes after it is not kept', async () => {
  const d1 = await seeded('LATE');
  const begunAt = new Date();
  expect(await createD1LibraryDeletion(d1).deleteEverything('gone', mine)).toBe(true);
  const emptied = await everything(d1);
  const deletedAt = await d1
    .prepare("SELECT deleted_at FROM deletions WHERE id = 'gone'")
    .first<number>('deleted_at');

  for (const [at, key] of [
    [begunAt, 'late'],
    [begunAt, undefined],
    // In the same millisecond it cannot be told which came first.
    [new Date(Number(deletedAt)), 'same'],
  ] as const) {
    await expect(lateSave(d1, at, key)).rejects.toThrow(/emptied/);
  }
  const { preferences } = createD1Storage(d1);
  await preferences.save({ timeZone: 'Europe/London' }, begunAt);
  const imports = createD1LibraryImport(d1, createTestIds());
  await imports.start('late', {} as ImportAbout, begunAt);

  expect(await everything(d1)).toEqual(emptied);

  const after = new Date(Number(deletedAt) + 1);
  expect(await lateSave(d1, after, 'new')).toMatchObject({
    outcome: 'done',
    results: [{ saved: true }],
  });
  await preferences.save({ timeZone: 'Europe/London' }, after);
  expect(await preferences.read()).toEqual({ timeZone: 'Europe/London' });
  await imports.start('new', {} as ImportAbout, after);
  expect((await imports.find()).waiting).toBe('new');
});
