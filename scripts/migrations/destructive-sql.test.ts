import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { findDestructiveSql } from './destructive-sql.ts';

const kindsIn = (sql: string) => findDestructiveSql(sql).map(({ kind }) => kind);

test.for([
  ['drop table', 'DROP TABLE tags;'],
  ['drop table', 'drop table if exists main.`tags`'],
  ['drop table', '/* tidy up */ DROP/**/TABLE "tags";'],
  ['drop table', 'CREATE TABLE a (b);\n-- then\nDROP TABLE tags;'],
  ['drop table', '\uFEFFDROP TABLE tags;'],
  ['drop table', 'CREATE TABLE trigger (id text); DROP TABLE viewings;'],
  ['drop table', 'CREATE UNIQUE INDEX trigger ON a (b); DROP TABLE viewings;'],
  ['drop trigger', 'DROP TRIGGER IF EXISTS a;'],
  ['drop view', 'DROP VIEW a;'],
  ['drop column', 'ALTER TABLE stubs DROP COLUMN colour;'],
  ['drop column', 'ALTER TABLE "main"."stubs" DROP colour;'],
  ['delete', 'DELETE FROM viewings WHERE rating IS NULL;'],
  ['delete', 'WITH old AS (SELECT id FROM stubs) DELETE FROM viewings WHERE stub_id IN old;'],
  ['delete', "REPLACE INTO tags VALUES ('a');"],
  ['delete', "INSERT OR REPLACE INTO tags VALUES ('a');"],
  ['update', 'UPDATE stubs SET rating = rating * 2;'],
  ['update', 'WITH a AS (SELECT 1), b(c) AS (SELECT 2) UPDATE stubs SET rating = 1;'],
  ['update', "INSERT INTO tags VALUES ('a') ON CONFLICT (id) DO UPDATE SET name = 'b';"],
] as const)('finds a %s in: %s', ([kind, sql]) => {
  expect(kindsIn(sql)).toEqual([kind]);
});

test.for([
  [
    'a copy that takes the old name',
    `PRAGMA foreign_keys=OFF;
     CREATE TABLE \`__new_tags\` (id text);
     INSERT INTO \`__new_tags\` SELECT id FROM tags;
     DROP TABLE \`tags\`;
     ALTER TABLE \`__new_tags\` RENAME TO \`tags\`;`,
  ],
  [
    'an old table moved aside',
    'ALTER TABLE Tags RENAME TO old; CREATE TABLE tags (id); INSERT INTO tags SELECT * FROM old; DROP TABLE old;',
  ],
  ['a table made again', 'DROP TABLE tags; CREATE TABLE IF NOT EXISTS main.tags (id text);'],
] as const)('finds a table rebuild through %s', ([, sql]) => {
  expect(kindsIn(sql)).toEqual(['rebuild table']);
});

test('reports each destructive statement, and only those', () => {
  const sql = `
    CREATE TABLE a (id text);
    DELETE FROM b
      WHERE id = 'x;y';
    -- DROP TABLE c;
    UPDATE d SET e = 1`;

  expect(findDestructiveSql(sql)).toEqual([
    { kind: 'delete', name: 'b', statement: "DELETE FROM b\n      WHERE id = 'x;y'" },
    { kind: 'update', name: 'd', statement: 'UPDATE d SET e = 1' },
  ]);
});

test('finds what follows a trigger', () => {
  const trigger = `CREATE TEMP TRIGGER t AFTER UPDATE ON a BEGIN
    UPDATE b SET c = CASE WHEN 1 THEN 2 END;
    DELETE FROM b;
  END;`;

  expect(kindsIn(`${trigger} DROP TABLE a;`)).toEqual(['update', 'delete', 'drop table']);
});

test.for([
  '',
  '-- DROP TABLE tags;',
  '/* DELETE FROM tags; */ SELECT 1;',
  "INSERT INTO tags VALUES ('it''s; DROP TABLE tags; --');",
  'CREATE TABLE "drop table" ([delete;] text, `update` text);',
  'CREATE TABLE a (b text REFERENCES c(d) ON DELETE CASCADE ON UPDATE CASCADE);',
  'CREATE TABLE a (updated_at integer, deleted integer);',
  'CREATE TRIGGER t AFTER DELETE ON a BEGIN INSERT INTO b VALUES (1); DELETE FROM title_search; END;',
  'ALTER TABLE a ADD COLUMN "drop" text;',
  'ALTER TABLE "drop" ADD COLUMN b text;',
  'ALTER TABLE a RENAME COLUMN b TO c;',
  'DROP INDEX a;',
  "INSERT INTO a SELECT replace(b, 'x', 'y') FROM c;",
  'INSERT INTO a VALUES (1) ON CONFLICT DO NOTHING;',
  'WITH a AS (SELECT 1) INSERT INTO b SELECT * FROM a;',
  'PRAGMA defer_foreign_keys = ON;',
])('leaves harmless SQL alone: %s', (sql) => {
  expect(findDestructiveSql(sql)).toEqual([]);
});

test('finds what a new trigger does to rows, because a later migration could fire it', () => {
  const trigger = `CREATE TRIGGER t AFTER INSERT ON a WHEN NEW.begin > 1 BEGIN
    DELETE FROM viewings;
    UPDATE title_search SET names = '';
    UPDATE stubs SET rating = CASE WHEN 1 THEN 2 END;
  END;`;

  expect(findDestructiveSql(trigger)).toEqual([
    { kind: 'delete', name: 'viewings', statement: 'DELETE FROM viewings', byTrigger: true },
    {
      kind: 'update',
      name: 'stubs',
      statement: 'UPDATE stubs SET rating = CASE WHEN 1 THEN 2 END',
      byTrigger: true,
    },
  ]);
});

test('the triggers that keep the search index in step are no finding', () => {
  const sql = readFileSync('migrations/0001_search_and_triggers.sql', 'utf8');

  expect(findDestructiveSql(sql)).toEqual([]);
});

test.for([
  'DROP TABLE IF EXISTS main."Tags"',
  "DROP TABLE 'tags'",
  'ALTER TABLE tags DROP COLUMN name',
  'DELETE FROM main.tags',
  'REPLACE INTO tags VALUES (1)',
  'INSERT OR REPLACE INTO [tags] VALUES (1)',
  'INSERT INTO tags VALUES (1) ON CONFLICT DO UPDATE SET name = 1',
  'UPDATE tags SET name = 1',
  'UPDATE OR REPLACE tags SET name = 1',
  'WITH a AS (SELECT 1) DELETE FROM tags',
])('names the table in: %s', (sql) => {
  expect(findDestructiveSql(sql).map(({ name }) => name)).toEqual(['tags']);
});
