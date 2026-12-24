import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { checkMigrations, readMigrationSet, upgradeProblems } from './check.ts';
import { findDestructiveSql } from './destructive-sql.ts';
import { lossProblems } from './library.ts';
import { openLocalDatabases } from './local-d1.ts';
import { statementsIn } from './sql.ts';

const current = readMigrationSet('.');
const none = { migrations: new Map<string, string>(), seed: '' };
const statements = [...current.migrations.values()].flatMap(statementsIn).map(({ text }) => text);

/**
 * The way to rebuild a table on D1, which cannot switch foreign keys off. The
 * table keeps its name throughout, so that what points to it still does.
 */
function rebuild(table: string, { withTriggers = true } = {}): string {
  const made = statements.filter(
    (sql) =>
      sql.startsWith(`CREATE TABLE \`${table}\``) ||
      (/^CREATE (UNIQUE )?INDEX/.test(sql) && sql.includes(` ON \`${table}\` `)),
  );
  const triggers = statements.filter((sql) => new RegExp(`^CREATE .* ON ${table}\\b`).test(sql));
  const [createTable, ...indexes] = made;
  return [
    'PRAGMA defer_foreign_keys = ON',
    `CREATE TABLE held AS SELECT * FROM ${table}`,
    `DROP TABLE ${table}`,
    createTable,
    `INSERT INTO ${table} SELECT * FROM held`,
    'DROP TABLE held',
    ...indexes,
    ...(withTriggers ? triggers : []),
  ]
    .map((sql) => `${sql};`)
    .join('\n');
}

/** Gives a seeded library one more migration. */
async function upgradeWith(sql: string) {
  const { databases, close } = await openLocalDatabases(['LIBRARY']);
  const { d1 } = databases.LIBRARY;
  try {
    const problems = await upgradeProblems(
      databases.LIBRARY,
      current,
      new Map([...current.migrations, ['9999_next.sql', sql]]),
      findDestructiveSql(sql),
    ).catch((error: Error) => [error.message]);
    const viewings = await d1.prepare('SELECT count(*) AS n FROM viewings').first<number>('n');
    return { problems, viewings };
  } finally {
    await close();
  }
}

test.for(['titles', 'stubs', 'viewings', 'tags', 'stub_tags'])(
  'rebuilding %s keeps every row, foreign key and search trigger',
  async (table) => {
    expect(findDestructiveSql(rebuild(table)).map(({ kind }) => kind)).toEqual([
      'rebuild table',
      'rebuild table',
    ]);
    expect(await upgradeWith(rebuild(table))).toEqual({ problems: [], viewings: 2 });
  },
);

test('a rebuild that forgets the search triggers is caught', async () => {
  expect(await upgradeWith(rebuild('titles', { withTriggers: false }))).toMatchObject({
    problems: [expect.stringContaining('The search index no longer follows titles')],
  });
});

test('the rebuild that Drizzle Kit writes fails on a table with children, and loses nothing', async () => {
  const sql = `PRAGMA foreign_keys=OFF;
    CREATE TABLE __new_tags (id text PRIMARY KEY NOT NULL, name text NOT NULL, created_at integer NOT NULL, updated_at integer NOT NULL);
    INSERT INTO __new_tags SELECT * FROM tags;
    DROP TABLE tags;
    ALTER TABLE __new_tags RENAME TO tags;
    PRAGMA foreign_keys=ON;`;

  expect(await upgradeWith(sql)).toEqual({
    problems: [expect.stringContaining('9999_next.sql does not apply')],
    viewings: 2,
  });
});

test('an upgrade that breaks a foreign key says so in words', async () => {
  const sql = "PRAGMA defer_foreign_keys = ON; DELETE FROM titles WHERE id = 'title-film';";

  expect(await upgradeWith(sql)).toEqual({
    problems: [expect.stringContaining('a foreign key is still broken')],
    viewings: 2,
  });
});

test('an upgrade that leaves the search index out of step is caught', async () => {
  expect(await upgradeWith('DELETE FROM title_search;')).toMatchObject({
    problems: [expect.stringContaining('The search index does not hold')],
  });
});

const rows = (...values: Record<string, unknown>[]) => new Map([['tags', values]]);

test.for([
  ['a missing table', new Map(), 'drop table', 'The table tags is gone.'],
  ['a missing row', rows({ id: 1, name: 'a' }), 'delete', 'tags had 2 rows and now has 1.'],
  [
    'swapped columns',
    rows({ id: 1, name: 'b' }, { id: 2, name: 'a' }),
    'update',
    'Some rows of tags have changed.',
  ],
] as const)('%s is a loss, unless the SQL says so', ([, after, kind, problem]) => {
  const before = rows({ id: 1, name: 'a' }, { id: 2, name: 'b' });

  expect(lossProblems(before, after, new Set())).toEqual([problem]);
  expect(lossProblems(before, after, new Set([kind]))).toEqual([]);
});

test('added rows and columns are no loss', () => {
  const after = rows({ id: 2, name: 'b', colour: 1 }, { id: 1, name: 'a', colour: null });

  expect(lossProblems(rows({ id: 1, name: 'a' }), after, new Set())).toEqual([]);
});

let repository: string;

beforeEach(() => {
  repository = mkdtempSync(join(tmpdir(), 'counterfoil-check-'));
  cpSync('migrations', join(repository, 'migrations'), { recursive: true });
  cpSync('scripts/migrations/seed.sql', join(repository, 'scripts/migrations/seed.sql'));
});

afterEach(() => rmSync(repository, { recursive: true }));

const addMigration = (sql: string) =>
  writeFileSync(join(repository, 'migrations/9999_next.sql'), sql);

test('passes whether or not main has these migrations yet', async () => {
  const passed = { problems: [], destructive: [] };

  expect(await checkMigrations(repository, none)).toEqual(passed);
  expect(await checkMigrations(repository, current)).toEqual(passed);
});

test('fails when a migration on main was renamed', async () => {
  renameSync(
    join(repository, 'migrations/0000_library.sql'),
    join(repository, 'migrations/0000_renamed.sql'),
  );

  expect((await checkMigrations(repository, current)).problems).toContainEqual(
    expect.stringContaining('0000_library.sql is on main but not here'),
  );
});

test('fails when the migrations and the Drizzle schema disagree', async () => {
  addMigration(`
    ALTER TABLE stubs ADD COLUMN mood text;
    CREATE INDEX stubs_mood ON stubs (mood);
    CREATE TABLE extra (id text CHECK (id <> ''), stub_id text REFERENCES stubs (id));
  `);
  const { problems } = await checkMigrations(repository, none);

  expect(problems).toContainEqual(expect.stringMatching(/^stubs: only the migrations.*"mood"/));
  expect(problems).toContainEqual(expect.stringMatching(/^stubs: only.*"stubs_mood"/));
  expect(problems).toContainEqual("extra: only the migrations have CHECK ( id <> '' )");
  expect(problems).toContainEqual(expect.stringMatching(/^extra: only the migrations.*"stub_id"/));
  expect(problems).toContain('scripts/migrations/seed.sql has no rows for extra.');
});

test('fails when a constraint in the Drizzle schema is not in the migrations', async () => {
  const weaker = [...current.migrations].map(([file, sql]) => [
    file,
    sql.replace('between 1 and 10', 'between 1 and 5'),
  ]);
  for (const [file, sql] of weaker)
    writeFileSync(join(repository, `migrations/${file}`), sql ?? '');
  writeFileSync(
    join(repository, 'scripts/migrations/seed.sql'),
    current.seed.replace(' 9,', ' 5,'),
  );

  expect((await checkMigrations(repository, none)).problems).toEqual([
    expect.stringMatching(/^stubs: only the migrations have CHECK .*between 1 and 5/),
    expect.stringMatching(/^stubs: only the Drizzle schema has CHECK .*between 1 and 10/),
  ]);
});

test('fails when the Drizzle snapshot is stale', async () => {
  writeFileSync(join(repository, 'migrations/meta/9999_snapshot.json'), '{"tables":{}}');

  expect((await checkMigrations(repository, none)).problems).toEqual([
    expect.stringContaining('Run pnpm exec drizzle-kit generate'),
  ]);
});

test('reports destructive SQL in new migrations, without failing for it', async () => {
  addMigration("DELETE FROM viewings WHERE id = 'viewing-film';");

  expect(await checkMigrations(repository, current)).toEqual({
    problems: [],
    destructive: [
      {
        file: '9999_next.sql',
        kind: 'delete',
        statement: "DELETE FROM viewings WHERE id = 'viewing-film'",
      },
    ],
  });
});
