import type { D1Database } from '@cloudflare/workers-types';
import { Miniflare } from 'miniflare';
import type { MigrationFiles } from './migrations/history.ts';
import { statementsIn } from './migrations/sql.ts';

export type LocalDatabase = {
  d1: D1Database;
  /** Applies those not applied before, one at a time, and keeps the same list of them as `cf`. */
  migrate(migrations: MigrationFiles): Promise<void>;
};

function explain(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  return message.includes('internal error')
    ? `${message}. D1 says no more than this when a foreign key is still broken at the end of a migration.`
    : message;
}

/** What `cf d1 migrations apply` does. A test compares the two. */
export async function migrate(d1: D1Database, migrations: MigrationFiles): Promise<void> {
  await d1
    .prepare(
      `CREATE TABLE IF NOT EXISTS d1_migrations(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
      )`,
    )
    .run();
  const { results } = await d1.prepare('SELECT name FROM d1_migrations').all<{ name: string }>();
  const applied = new Set(results.map(({ name }) => name));
  for (const [file, sql] of migrations) {
    if (applied.has(file)) continue;
    try {
      await d1.batch([
        ...statementsIn(sql).map(({ text }) => d1.prepare(text)),
        d1.prepare('INSERT INTO d1_migrations (name) VALUES (?)').bind(file),
      ]);
    } catch (cause) {
      throw new Error(`${file} does not apply. ${explain(cause)}`, { cause });
    }
  }
}

/** Empty databases in the real Workers runtime, which are gone once closed. */
export async function openLocalDatabases<Name extends string>(
  names: readonly Name[],
): Promise<{ databases: Record<Name, LocalDatabase>; close(): Promise<void> }> {
  const runtime = new Miniflare({
    // Left alone, it asks Cloudflare where this computer is.
    cf: false,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: 'local-databases',
          compatibilityDate: '2026-12-16',
          env: Object.fromEntries(names.map((name) => [name, { type: 'd1', id: name }])),
          manifest: {
            mainModule: 'worker.js',
            modules: { 'worker.js': { type: 'esm', contents: 'export default {};' } },
          },
        },
      },
    ],
  });
  const open = async (name: Name): Promise<[Name, LocalDatabase]> => {
    // The same interface, from Miniflare's own copy of the types.
    const d1 = (await runtime.getD1Database(name)) as unknown as D1Database;
    return [name, { d1, migrate: (migrations) => migrate(d1, migrations) }];
  };
  const databases = Object.fromEntries(await Promise.all(names.map(open)));
  return {
    databases: databases as Record<Name, LocalDatabase>,
    close: () => runtime.dispose(),
  };
}
