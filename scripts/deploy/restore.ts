import { join } from 'node:path';
import { readMigrations } from '../migrations/history.ts';
import {
  differences,
  listBackups,
  loadRows,
  readBackup,
  readLibraryRows,
  tablesPresent,
} from './backup.ts';
import { createCloudflare } from './cloudflare.ts';
import type { Run } from './commands.ts';
import { Stopped } from './stopped.ts';
import { createWrangler } from './wrangler.ts';

const required = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'BACKUPS_KV_ID',
  'NEW_DATABASE_ID',
] as const;

type Options = {
  environment: Record<string, string | undefined>;
  plainEnvironment: Record<string, string>;
  /** Which backup. All of them are listed if it is left out. */
  name: string | undefined;
  repository: string;
  fetch: typeof fetch;
  run: Run;
  wait: (milliseconds: number) => Promise<void>;
  print: (line: string) => void;
};

/** Puts a backup into a new, empty database. The owner runs it, on their own computer. */
export async function restore(options: Options): Promise<void> {
  const { environment, name, repository, print } = options;
  const missing = required.filter((one) => !environment[one]);
  if (missing.length > 0) throw new Stopped(`Set ${missing.join(', ')} first.`);
  const value = (one: (typeof required)[number]) => environment[one] ?? '';

  const account = {
    accountId: value('CLOUDFLARE_ACCOUNT_ID'),
    token: value('CLOUDFLARE_API_TOKEN'),
  };
  const cloudflare = createCloudflare(account, options);
  const storage = cloudflare.storage(value('BACKUPS_KV_ID'));
  if (!name) {
    const names = await listBackups(storage);
    print(names.length > 0 ? names.join('\n') : 'There are no backups.');
    return;
  }

  const { query } = cloudflare.database(value('NEW_DATABASE_ID'));
  if ((await tablesPresent(query)).length > 0) {
    throw new Stopped('That database is not empty. Make a new one, so that nothing is lost.');
  }
  const { manifest, lines } = await readBackup(storage, name, options.wait);
  const all = readMigrations(join(repository, 'migrations'));
  const lacking = manifest.migrations.filter((file) => !all.has(file));
  if (lacking.length > 0) {
    throw new Stopped(`Update this copy of the repository. It lacks ${lacking.join(', ')}.`);
  }

  const wrangler = createWrangler({
    repository,
    account,
    configure: (migrationsFolder) => ({
      name: 'restore',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'restored',
          database_id: value('NEW_DATABASE_ID'),
          migrations_dir: migrationsFolder,
        },
      ],
    }),
    run: options.run,
    environment: options.plainEnvironment,
  });
  const migrations = new Map([...all].filter(([file]) => manifest.migrations.includes(file)));
  const { ok, output } = await wrangler.migrate(migrations);
  if (!ok) throw new Stopped(`The tables could not be made.\n${output}`);
  await loadRows(query, lines);
  const different = differences(lines, await readLibraryRows(query));
  if (different.length > 0)
    throw new Stopped(`Not the same as the backup: ${different.join(', ')}.`);
  print(`Restored ${lines.length} rows from ${name}, and compared every one.`);
}
