import { cpSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { type LocalDatabase, openLocalDatabases } from '../local-d1.ts';
import { checkMigrations, readMigrationSet, upgradeProblems } from './check.ts';
import { findDestructiveSql } from './destructive-sql.ts';
import { lossProblems } from './library.ts';

// The tests of the whole check start a runtime of their own, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const current = readMigrationSet('.');
const none = { migrations: new Map<string, string>(), seed: '' };

/** Everything the migrations have made, as SQLite now has it, because later ones alter it. */
let statements: string[] = [];

// Starting the runtime is slow, so the tests share one and each upgrade takes an unused database.
const names = Array.from({ length: 30 }, (_, index) => `LIBRARY_${index}`);
let runtime: Awaited<ReturnType<typeof openLocalDatabases>>;
let used = 0;

function emptyDatabase(): LocalDatabase {
  const database = runtime.databases[names[used] ?? ''];
  if (!database) throw new Error('These tests need more databases than there are names');
  used += 1;
  return database;
}

beforeAll(async () => {
  runtime = await openLocalDatabases(names);
  const library = emptyDatabase();
  await library.migrate(current.migrations);
  const { results } = await library.d1
    .prepare('SELECT sql FROM sqlite_master WHERE sql IS NOT NULL')
    .all<{ sql: string }>();
  statements = results.map(({ sql }) => sql);
}, 30_000);

afterAll(() => runtime.close());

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
  const triggers = statements.filter(
    (sql) => sql.startsWith('CREATE TRIGGER') && /\sON (\w+)/.exec(sql)?.[1] === table,
  );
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
async function upgradeWith(sql: string, excused = findDestructiveSql(sql)) {
  const library = emptyDatabase();
  const problems = await upgradeProblems(
    library,
    current,
    new Map([...current.migrations, ['9999_next.sql', sql]]),
    excused,
  ).catch((error: Error) => [error.message]);
  const viewings = await library.d1
    .prepare('SELECT count(*) AS n FROM viewings')
    .first<number>('n');
  return { problems, viewings };
}

test.for(['titles', 'stubs', 'viewings', 'tags', 'stub_tags', 'changes'])(
  'rebuilding %s keeps every row, foreign key and search trigger',
  async (table) => {
    const found = findDestructiveSql(rebuild(table));
    const rebuilt = found.filter(({ kind }) => kind === 'rebuild table');
    expect(rebuilt).toHaveLength(2);
    // The rest is what a trigger of the table does when a row is deleted. The rebuild does
    // not fire it, so what it would delete is not excused here.
    const byTriggers = found.filter((each) => !rebuilt.includes(each));
    expect(byTriggers.map(({ kind, name }) => [kind, name])).toEqual(
      table === 'titles'
        ? [
            ['delete', 'seasons'],
            ['delete', 'season_refreshes'],
          ]
        : [],
    );
    expect(await upgradeWith(rebuild(table), rebuilt)).toEqual({ problems: [], viewings: 2 });
  },
);

test.for(['titles', 'viewings', 'changes'])(
  'a rebuild of %s that forgets its triggers is caught',
  async (table) => {
    const { problems } = await upgradeWith(rebuild(table, { withTriggers: false }));

    expect(problems).toContainEqual(
      expect.stringMatching(new RegExp(`The trigger ${table}_\\w+ is gone`)),
    );
  },
);

test('a trigger or view may be lost or changed only by naming it', async () => {
  const { problems } = await upgradeWith(
    'DROP TRIGGER changes_no_delete; DROP TABLE changes; CREATE TABLE changes (id text);',
  );
  expect(problems.filter((problem) => problem.includes('trigger'))).toEqual([
    expect.stringContaining('changes_no_replace is gone'),
    expect.stringContaining('changes_no_update is gone'),
  ]);

  // Dropping the table takes the trigger with it, so this changes it without a word.
  const quietly = rebuild('changes').replace("'changes are append-only", "'changes are permanent");
  expect((await upgradeWith(quietly)).problems).toEqual([
    expect.stringMatching(/The trigger changes_no_\w+ has changed/),
  ]);

  const openly = `DROP VIEW title_search_text; CREATE VIEW title_search_text AS SELECT 1 AS row_number,
    '' AS names, '' AS alternative_names, '' AS reactions, '' AS tags;`;
  expect((await upgradeWith(openly)).problems.join()).not.toContain('The view');
});

test('deleting from one table does not excuse losing rows from another', async () => {
  const emptied = rebuild('suggestions').replace('FROM held', 'FROM held WHERE 0');

  expect(await upgradeWith(`DELETE FROM idempotency_keys;\n${emptied}`)).toMatchObject({
    problems: [expect.stringContaining('suggestions had 1 rows and now has 0')],
  });
});

test('a rebuild that leaves out a column is caught, unless the column is dropped by name', async () => {
  const [columns] = /(?<=INSERT INTO stubs )\([^)]+\)/.exec(current.seed) ?? [''];
  const kept = columns.replace(' where_watched,', '');
  const without = rebuild('stubs')
    .replace('\t`where_watched` text,\n', '')
    .replace('INSERT INTO stubs SELECT *', `INSERT INTO stubs ${kept} SELECT ${kept.slice(1, -1)}`);

  expect(await upgradeWith(without)).toMatchObject({
    problems: [expect.stringContaining('stubs has lost its column where_watched')],
  });
  expect(await upgradeWith('ALTER TABLE stubs DROP COLUMN where_watched;')).toMatchObject({
    problems: [],
  });
});

test('a rebuild that blanks a column is caught', async () => {
  const blanked = rebuild('titles').replace(
    'SELECT * FROM held',
    `SELECT id, kind, name, original_name, alternative_names, year, end_year, runtime_minutes,
       original_language, NULL, image_ref, source, source_licence, refreshed_at, created_at, updated_at
     FROM held`,
  );

  expect(await upgradeWith(blanked)).toMatchObject({
    problems: [expect.stringContaining('Some rows of titles have changed')],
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
] as const)('%s is a loss, unless the SQL says so of that table', ([, after, kind, problem]) => {
  const before = rows({ id: 1, name: 'a' }, { id: 2, name: 'b' });

  expect(lossProblems(before, after, [])).toEqual([problem]);
  expect(lossProblems(before, after, [{ kind, name: 'stubs', statement: '' }])).toEqual([problem]);
  expect(lossProblems(before, after, [{ kind, name: 'tags', statement: '' }])).toEqual([]);
});

test('added rows and columns are no loss', () => {
  const after = rows({ id: 2, name: 'b', colour: 1 }, { id: 1, name: 'a', colour: null });

  expect(lossProblems(rows({ id: 1, name: 'a' }), after, [])).toEqual([]);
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

test('passes when main has none of these migrations yet', async () => {
  // Whatever these migrations drop on purpose is reported again.
  expect((await checkMigrations(repository, none)).problems).toEqual([]);
});

test('passes when main has all of these migrations', async () => {
  expect(await checkMigrations(repository, current)).toEqual({ problems: [], destructive: [] });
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

test('fails when the seed leaves a column empty in every row', async () => {
  addMigration('ALTER TABLE stubs ADD COLUMN mood text;');

  expect((await checkMigrations(repository, none)).problems).toContain(
    'scripts/migrations/seed.sql gives stubs.mood no value in any row.',
  );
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
        name: 'viewings',
        statement: "DELETE FROM viewings WHERE id = 'viewing-film'",
      },
    ],
  });
});
