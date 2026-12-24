import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from './history.ts';

let d1: D1Database;
let close: () => Promise<void>;

beforeAll(async () => {
  const local = await openLocalDatabases(['LIBRARY']);
  close = local.close;
  d1 = local.databases.LIBRARY.d1;
  await local.databases.LIBRARY.migrate(readMigrations('migrations'));
}, 30_000);

afterAll(() => close());

const run = (...statements: string[]) => d1.batch(statements.map((sql) => d1.prepare(sql)));

async function search(words: string): Promise<string[]> {
  const { results } = await d1
    .prepare(
      `SELECT title_id FROM title_search
       JOIN title_search_rows ON row_number = title_search.rowid
       WHERE title_search MATCH ? ORDER BY title_id`,
    )
    .bind(words)
    .all<{ title_id: string }>();
  return results.map(({ title_id }) => title_id);
}

const title = (id: string, name: string, kind = 'film') =>
  `INSERT INTO titles (id, kind, name, source, created_at, updated_at) VALUES ('${id}', '${kind}', '${name}', 'manual', 1, 1)`;
const stub = (id: string, titleId: string, reaction: string | null = null) =>
  `INSERT INTO stubs (id, title_id, status, reaction, created_at, updated_at) VALUES ('${id}', '${titleId}', 'watched', ${reaction ? `'${reaction}'` : 'NULL'}, 1, 1)`;
const viewing = (id: string, stubId: string, reaction: string) =>
  `INSERT INTO viewings (id, stub_id, date_precision, completed, reaction, created_at, updated_at) VALUES ('${id}', '${stubId}', 'unknown', 1, '${reaction}', 1, 1)`;
const tag = (id: string, name: string) => `INSERT INTO tags VALUES ('${id}', '${name}', 1, 1)`;
const link = (stubId: string, tagId: string) =>
  `INSERT INTO stub_tags VALUES ('${stubId}', '${tagId}', 1)`;

/** Children first, as the schema has no cascades. */
const emptyLibrary = ['stub_tags', 'viewings', 'stubs', 'tags', 'titles'].map(
  (table) => `DELETE FROM ${table}`,
);

beforeEach(async () => {
  await run(...emptyLibrary);
});

test('emptying the library empties the search index', async () => {
  await run(title('a', 'Example'), stub('s', 'a', 'Fine'), tag('t', 'cosy'), link('s', 't'));
  await run(...emptyLibrary);

  const { results } = await d1.prepare('SELECT rowid FROM title_search').all();
  expect(results).toEqual([]);
  expect((await d1.prepare('SELECT * FROM title_search_rows').all()).results).toEqual([]);
});

test('"Shogun" finds "Shōgun", and "Shōgun" finds "Shogun"', async () => {
  await run(title('a', 'Shōgun'), title('b', 'Shogun'), title('c', 'Example'));

  expect(await search('Shogun')).toEqual(['a', 'b']);
  expect(await search('shōgun')).toEqual(['a', 'b']);
  // The same letter written as two characters.
  expect(await search('Sho\u0304gun')).toEqual(['a', 'b']);
});

test('finds a title by its name, original name and alternative names, and follows changes', async () => {
  await run(title('a', 'Lighthouse'), title('b', 'Example'));
  await run(
    `UPDATE titles SET original_name = 'Tōdai', alternative_names = '["Le Phare", "Say \\"Lantern\\""]' WHERE id = 'a'`,
  );
  for (const word of ['Lighthouse', 'todai', 'phare', 'lantern']) {
    expect(await search(word)).toEqual(['a']);
  }

  await run(
    "UPDATE titles SET name = 'Harbour', original_name = NULL, alternative_names = '[]' WHERE id = 'a'",
  );
  for (const word of ['Lighthouse', 'todai', 'phare', 'lantern']) {
    expect(await search(word)).toEqual([]);
  }
  expect(await search('harbour')).toEqual(['a']);
});

test('forgets a deleted title and nothing else', async () => {
  await run(title('a', 'Lighthouse one'), title('b', 'Lighthouse two'));

  await run("DELETE FROM titles WHERE id = 'a'");

  expect(await search('lighthouse')).toEqual(['b']);
});

test("follows a stub's reaction when it is added, changed, cleared and deleted", async () => {
  await run(title('a', 'Example'), stub('s', 'a', 'Gripping'));
  expect(await search('gripping')).toEqual(['a']);

  await run("UPDATE stubs SET reaction = 'Tedious' WHERE id = 's'");
  expect(await search('gripping')).toEqual([]);
  expect(await search('tedious')).toEqual(['a']);

  await run("UPDATE stubs SET reaction = NULL WHERE id = 's'");
  expect(await search('tedious')).toEqual([]);

  await run("UPDATE stubs SET reaction = 'Tedious' WHERE id = 's'");
  await run("DELETE FROM stubs WHERE id = 's'");
  expect(await search('tedious')).toEqual([]);
  expect(await search('example')).toEqual(['a']);
});

test("follows a viewing's reaction when it is added, changed and deleted", async () => {
  await run(title('a', 'Example'), stub('s', 'a', 'Overall'));
  await run(viewing('v', 's', 'Gripping'), viewing('w', 's', 'Noisy'));
  expect(await search('gripping')).toEqual(['a']);
  expect(await search('noisy')).toEqual(['a']);

  await run("UPDATE viewings SET reaction = 'Tedious' WHERE id = 'v'");
  expect(await search('gripping')).toEqual([]);
  expect(await search('tedious')).toEqual(['a']);

  await run("DELETE FROM viewings WHERE id = 'v'");
  expect(await search('tedious')).toEqual([]);
  expect(await search('noisy AND overall')).toEqual(['a']);
});

test('follows tags when they are added, renamed, moved and removed', async () => {
  await run(title('a', 'One'), title('b', 'Two'), stub('s', 'a'), stub('r', 'b'));
  await run(tag('t', 'cosy'), tag('u', 'rainy'), link('s', 't'), link('r', 't'));
  expect(await search('cosy')).toEqual(['a', 'b']);

  await run("UPDATE tags SET name = 'snug' WHERE id = 't'");
  expect(await search('cosy')).toEqual([]);
  expect(await search('snug')).toEqual(['a', 'b']);

  await run("UPDATE stub_tags SET tag_id = 'u' WHERE stub_id = 's'");
  expect(await search('snug')).toEqual(['b']);
  expect(await search('rainy')).toEqual(['a']);

  await run("DELETE FROM stub_tags WHERE stub_id = 'r'");
  expect(await search('snug')).toEqual([]);
});

test('takes reactions and tags along when a stub or viewing moves', async () => {
  await run(title('a', 'One'), title('b', 'Two'), title('c', 'Three'));
  await run(stub('s', 'a', 'Overall'), stub('r', 'c'), viewing('v', 's', 'Gripping'));
  await run(tag('t', 'cosy'), link('s', 't'));

  await run("UPDATE stubs SET title_id = 'b' WHERE id = 's'");
  expect(await search('overall')).toEqual(['b']);
  expect(await search('gripping')).toEqual(['b']);
  expect(await search('cosy')).toEqual(['b']);

  await run("UPDATE viewings SET stub_id = 'r' WHERE id = 'v'");
  expect(await search('gripping')).toEqual(['c']);
});

test('forgets the old words when a row is replaced', async () => {
  const replace = (sql: string) => sql.replace('INSERT', 'INSERT OR REPLACE');
  await run(title('a', 'Lighthouse'), stub('s', 'a', 'Gripping'), viewing('v', 's', 'Noisy'));
  await run(tag('t', 'cosy'), link('s', 't'));

  await run(replace(stub('s', 'a')));
  expect(await search('gripping')).toEqual([]);

  await run(replace(viewing('v', 's', 'Noisy')).replace("'Noisy'", 'NULL'));
  expect(await search('noisy')).toEqual([]);

  await run(replace(tag('t', 'snug')));
  expect(await search('cosy')).toEqual([]);
  expect(await search('snug')).toEqual(['a']);

  await run(replace(title('a', 'Harbour')));
  expect(await search('lighthouse')).toEqual([]);
  expect(await search('harbour AND snug')).toEqual(['a']);
  const indexed = d1.prepare('SELECT count(*) AS n FROM title_search');
  expect(await indexed.first('n')).toBe(1);

  await run(title('b', 'Other'), stub('r', 'b'));
  await expect(run(replace(viewing('v', 'r', 'Moved')))).rejects.toThrow('cannot move');
});

test('finds a stub by what was written before it', async () => {
  await run(
    'PRAGMA defer_foreign_keys = ON',
    ...[title('a', 'One'), tag('t', 'cosy'), link('s', 't'), viewing('v', 's', 'Noisy')],
    stub('s', 'a'),
  );

  expect(await search('cosy AND noisy')).toEqual(['a']);
});

test('a write that fails leaves the index as it was', async () => {
  await run(title('a', 'Lighthouse'));

  await expect(
    run("UPDATE titles SET name = 'Harbour'", 'INSERT INTO tags VALUES (1)'),
  ).rejects.toThrow();

  expect(await search('lighthouse')).toEqual(['a']);
});
