import { type LocalDatabase, openLocalDatabases } from '../local-d1.ts';
import { migrationProblems } from '../migrations/check.ts';
import { findDestructiveSql } from '../migrations/destructive-sql.ts';
import type { MigrationFiles } from '../migrations/history.ts';
import {
  type BackupKind,
  databaseTime,
  differences,
  loadRows,
  markChanged,
  queryLocally,
  readBackup,
  readLibraryRows,
  tablesPresent,
  unmarkChanged,
  writeBackup,
} from './backup.ts';
import type { Query } from './cloudflare.ts';
import { type Job, requireTime, type World } from './job.ts';
import { Stopped } from './stopped.ts';

export async function appliedMigrations(query: Query): Promise<string[]> {
  const found = await query("SELECT name FROM sqlite_master WHERE name = 'd1_migrations'");
  if (found.length === 0) return [];
  const rows = await query('SELECT name FROM d1_migrations ORDER BY id');
  return rows.map(({ name }) => String(name));
}

export function requireKnown(migrations: MigrationFiles, applied: readonly string[]): void {
  const unknown = applied.filter((name) => !migrations.has(name));
  if (unknown.length > 0) {
    throw new Stopped(`The database has migrations that this commit lacks: ${unknown.join(', ')}.`);
  }
}

const only = (migrations: MigrationFiles, names: readonly string[]): MigrationFiles =>
  new Map([...migrations].filter(([name]) => names.includes(name)));

/** What copying the library needs, of a deployment or of anything else. */
type Source = Pick<Job, 'say' | 'cloudflare' | 'storage' | 'commit' | 'migrations'> & {
  world: Pick<World, 'wait'>;
  settings: Pick<Job['settings'], 'D1_DATABASE_ID'>;
};

/**
 * Copies the library to the owner's own storage, reads it back from there, loads it into an
 * empty database and compares. It only reads production. What else is given can use the copy.
 * Returns the name of the backup.
 */
export async function copyLibrary(
  source: Source,
  kind: BackupKind,
  applied: readonly string[],
  use: (copy: LocalDatabase) => Promise<void> = async () => {},
): Promise<string> {
  const { world, settings, say, cloudflare, storage, commit, migrations } = source;
  const { query, bookmark } = cloudflare.database(settings.D1_DATABASE_ID);

  if (applied.length === 0 && (await tablesPresent(query)).length > 0) {
    throw new Stopped('The database has tables, but no record of the migrations that made them.');
  }
  // Before the first row, so that a copy of what is deleted while it is read never looks newer.
  const now = await databaseTime(query);
  const lines = await readLibraryRows(query);
  const about = { kind, commit, bookmark: await bookmark(), migrations: [...applied], now };
  const name = await writeBackup(storage, lines, about);
  const backup = await readBackup(storage, name, world.wait);

  const { databases, close } = await openLocalDatabases(['COPY']);
  try {
    const { d1, migrate } = databases.COPY;
    const queryCopy = queryLocally(d1);
    await migrate(only(migrations, applied));
    await loadRows(queryCopy, backup.lines);
    const different = differences(lines, await readLibraryRows(queryCopy));
    if (different.length > 0) {
      throw new Stopped(`The backup does not give back the same rows of ${different.join(', ')}.`);
    }
    say(`The backup ${name} was read back and matches the library.`);
    await use(databases.COPY);
    return name;
  } finally {
    await close();
  }
}

/** Backs the library up, and tries the new migrations on the copy. */
export function backUp(
  job: Job,
  applied: readonly string[],
  pending: readonly string[],
): Promise<string> {
  const { say, migrations } = job;
  return copyLibrary(job, 'backup', applied, async (copy) => {
    const destructive = pending.flatMap((file) => findDestructiveSql(migrations.get(file) ?? ''));
    const problems = await migrationProblems(copy, migrations, destructive);
    if (problems.length > 0) {
      // How many rows there are is the owner's business.
      const listed = problems.map((problem) => problem.replaceAll(/\b\d+\b/g, 'some')).join('\n');
      throw new Stopped(`The migrations do harm to a copy of the library.\n${listed}`);
    }
    say('The migrations work on a copy of the library.');
  });
}

export async function migrateProduction(
  job: Job,
  pending: readonly string[],
  backup: string,
): Promise<void> {
  const { settings, say, quote, cloudflare, storage, cf, migrations } = job;
  const { query, bookmark } = cloudflare.database(settings.D1_DATABASE_ID);
  requireTime(job);
  // Whoever has only this cannot use it without the owner's account.
  say(`The database just before the migrations is at bookmark ${await bookmark()}`);
  // Before, because a run can be cut off in the middle of it.
  await markChanged(storage, backup);
  const { ok, output } = await cf.migrate(settings.D1_DATABASE_ID, migrations);
  const applied = await appliedMigrations(query).catch(() => undefined);
  if (applied && !pending.some((name) => applied.includes(name))) {
    // It holds nothing that is gone, and must not push out one that does.
    await unmarkChanged(storage, backup).catch(() => say('The backup stays marked as needed.'));
  }
  if (!applied) {
    throw new Stopped(
      'Cloudflare did not say which migrations were applied. The old version goes on serving. Run this again.',
    );
  }
  const missing = pending.filter((name) => !applied.includes(name));
  if (ok && missing.length === 0) {
    say(`Applied ${pending.join(', ')}.`);
    return;
  }
  const done = pending.filter((name) => applied.includes(name));
  throw new Stopped(
    `A migration failed, and the old version goes on serving.\nApplied: ${done.join(', ') || 'none'}.\nFailed, and undone: ${missing[0] ?? 'none'}.\nNot tried: ${missing.slice(1).join(', ') || 'none'}.\n\n${quote(output)}`,
  );
}
