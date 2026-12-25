import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as schema from '#infrastructure/d1/schema.ts';
import { type LocalDatabase, openLocalDatabases } from '../local-d1.ts';
import { type DestructiveSql, findDestructiveSql } from './destructive-sql.ts';
import { historyProblems, type MigrationFiles, readMigrations } from './history.ts';
import {
  applySql,
  foreignKeyProblems,
  lossProblems,
  readLibrary,
  readTriggersAndViews,
  searchProblems,
  seedProblems,
  triggerAndViewProblems,
} from './library.ts';
import { driftProblems, snapshotProblems, sqlForSchema } from './schema-drift.ts';

/** Migrations, and invented rows that fit the schema they make. */
type MigrationSet = { migrations: MigrationFiles; seed: string };

type Report = {
  problems: string[];
  /** What the new migrations would lose or rewrite, for the person who reviews them. */
  destructive: (DestructiveSql & { file: string })[];
};

export function readMigrationSet(repository: string): MigrationSet {
  return {
    migrations: readMigrations(join(repository, 'migrations')),
    seed: readFileSync(join(repository, 'scripts/migrations/seed.sql'), 'utf8'),
  };
}

function readLastSnapshot(repository: string): { tables?: unknown } {
  const last = globSync(join(repository, 'migrations/meta/*_snapshot.json')).sort().at(-1);
  return last ? JSON.parse(readFileSync(last, 'utf8')) : {};
}

async function fromEmptyProblems(database: LocalDatabase, here: MigrationSet): Promise<string[]> {
  await database.migrate(here.migrations);
  await applySql(database.d1, here.seed);
  return [
    ...seedProblems(await readLibrary(database.d1)),
    ...(await foreignKeyProblems(database.d1)),
    ...(await searchProblems(database.d1)),
  ];
}

/** Gives a database with rows the new migrations, and looks for what they broke. */
export async function migrationProblems(
  { d1, migrate }: LocalDatabase,
  here: MigrationFiles,
  destructive: readonly DestructiveSql[],
): Promise<string[]> {
  const before = await readLibrary(d1);
  const triggersAndViews = await readTriggersAndViews(d1);
  await migrate(here);
  return [
    ...lossProblems(before, await readLibrary(d1), destructive),
    ...triggerAndViewProblems(triggersAndViews, await readTriggersAndViews(d1), destructive),
    ...(await foreignKeyProblems(d1)),
    ...(await searchProblems(d1)),
  ];
}

/** Gives a library on main's schema the new migrations, as a release would. */
export async function upgradeProblems(
  database: LocalDatabase,
  main: MigrationSet,
  here: MigrationFiles,
  destructive: readonly DestructiveSql[],
): Promise<string[]> {
  await database.migrate(main.migrations);
  await applySql(database.d1, main.seed);
  const problems = await migrationProblems(database, here, destructive);
  return problems.map((problem) => `After upgrading a library from main: ${problem}`);
}

export async function checkMigrations(repository: string, main: MigrationSet): Promise<Report> {
  const here = readMigrationSet(repository);
  const destructive = [...here.migrations]
    .filter(([file]) => !main.migrations.has(file))
    .flatMap(([file, sql]) => findDestructiveSql(sql).map((found) => ({ file, ...found })));

  const history = historyProblems(main.migrations, here.migrations);
  // Nothing else means much until the files themselves are right.
  if (history.length > 0) return { problems: history, destructive };

  const { databases, close } = await openLocalDatabases(['FROM_EMPTY', 'FROM_MAIN', 'EXPECTED']);
  try {
    const problems = await fromEmptyProblems(databases.FROM_EMPTY, here);
    await applySql(databases.EXPECTED.d1, await sqlForSchema(schema));
    problems.push(
      ...(await driftProblems(databases.FROM_EMPTY.d1, databases.EXPECTED.d1)),
      ...(await snapshotProblems(schema, readLastSnapshot(repository))),
    );
    // Main has nothing to upgrade until its first migration is there.
    if (main.migrations.size > 0) {
      problems.push(
        ...(await upgradeProblems(databases.FROM_MAIN, main, here.migrations, destructive)),
      );
    }
    return { problems, destructive };
  } finally {
    await close();
  }
}
