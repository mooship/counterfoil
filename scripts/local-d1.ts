import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { createTestHarness } from 'wrangler';
import type { MigrationFiles } from './migrations/history.ts';

export type LocalDatabase = {
  d1: D1Database;
  /** Applies those not applied before, just as Wrangler does for a real database. */
  migrate(migrations: MigrationFiles): Promise<void>;
};

function explain(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause);
  return message.includes('internal error')
    ? `${message}. D1 says no more than this when a foreign key is still broken at the end of a migration.`
    : message;
}

/** Empty databases in the real Workers runtime, which are gone once closed. */
export async function openLocalDatabases<Name extends string>(
  names: readonly Name[],
): Promise<{ databases: Record<Name, LocalDatabase>; close(): Promise<void> }> {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-d1-'));
  const migrationsFolder = (name: string) => join(folder, 'migrations', name);
  for (const name of names) mkdirSync(migrationsFolder(name), { recursive: true });

  const configPath = join(folder, 'wrangler.json');
  writeFileSync(join(folder, 'worker.js'), 'export default {};');
  writeFileSync(
    configPath,
    JSON.stringify({
      name: 'local-databases',
      main: 'worker.js',
      compatibility_date: '2026-12-16',
      send_metrics: false,
      d1_databases: names.map((name, index) => ({
        binding: name,
        database_name: name,
        database_id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`,
        migrations_dir: migrationsFolder(name),
      })),
    }),
  );

  const harness = createTestHarness({ workers: [{ configPath }] });
  await harness.listen();
  const worker = harness.getWorker<Record<string, D1Database>>();
  const bindings = await worker.getEnv();

  const open = (name: Name): LocalDatabase => {
    const d1 = bindings[name];
    if (!d1) throw new Error(`No local database called ${name}`);
    return {
      d1,
      async migrate(migrations) {
        for (const [file, sql] of migrations) {
          writeFileSync(join(migrationsFolder(name), file), sql);
          try {
            await worker.applyD1Migrations(name);
          } catch (cause) {
            throw new Error(`${file} does not apply. ${explain(cause)}`, { cause });
          }
        }
      },
    };
  };

  return {
    databases: Object.fromEntries(names.map((name) => [name, open(name)])) as Record<
      Name,
      LocalDatabase
    >,
    async close() {
      await harness.close();
      rmSync(folder, { recursive: true });
    },
  };
}
