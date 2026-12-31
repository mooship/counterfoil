import { join } from 'node:path';
import { readMigrations } from '../migrations/history.ts';
import {
  differences,
  listBackups,
  listCheckedWeekly,
  loadRows,
  readBackup,
  readLibraryRows,
  tablesPresent,
} from './backup.ts';
import { createCf } from './cf.ts';
import { createCloudflare } from './cloudflare.ts';
import type { Run } from './commands.ts';
import { Stopped } from './stopped.ts';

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
  /** Puts a question to the person. There is none without a terminal. */
  ask: ((question: string) => Promise<string>) | undefined;
  print: (line: string) => void;
};

/** Puts a backup into a new, empty database. The owner runs it, on their own computer. */
export async function restore(options: Options): Promise<void> {
  const { environment, name, repository, ask, print } = options;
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
    const names = [
      ...(await listCheckedWeekly(storage)),
      ...(await listBackups(storage, 'backup')),
    ];
    print(names.length > 0 ? names.join('\n') : 'There are no backups.');
    return;
  }

  if (!ask) {
    throw new Stopped('Run this in a terminal, as it asks you to type the name of the database.');
  }

  const database = cloudflare.database(value('NEW_DATABASE_ID'));
  const { query } = database;
  const target = await database.name();
  const requireEmpty = (tables: readonly string[]) => {
    if (tables.length > 0) {
      throw new Stopped('That database is not empty. Make a new one, so that nothing is lost.');
    }
  };
  const tables = await tablesPresent(query);
  const counted = `${tables.length} ${tables.length === 1 ? 'table' : 'tables'}`;
  print(`The target database is ${target}, with ${counted}.`);
  requireEmpty(tables);
  const { manifest, lines } = await readBackup(storage, name, options.wait);
  const all = readMigrations(join(repository, 'migrations'));
  const lacking = manifest.migrations.filter((file) => !all.has(file));
  if (lacking.length > 0) {
    throw new Stopped(`Update this copy of the repository. It lacks ${lacking.join(', ')}.`);
  }

  const answer = await ask(`Type ${target} to restore ${name} into it: `);
  if (answer !== target) {
    throw new Stopped('That is not the name of the database, so nothing was written.');
  }
  // Something may have filled it while the question waited.
  requireEmpty(await tablesPresent(query));

  const cf = createCf({
    repository,
    account,
    run: options.run,
    environment: options.plainEnvironment,
  });
  const migrations = new Map([...all].filter(([file]) => manifest.migrations.includes(file)));
  const { ok, output } = await cf.migrate(value('NEW_DATABASE_ID'), migrations);
  if (!ok) throw new Stopped(`The tables could not be made.\n${output}`);
  await loadRows(query, lines);
  const different = differences(lines, await readLibraryRows(query));
  if (different.length > 0)
    throw new Stopped(`Not the same as the backup: ${different.join(', ')}.`);
  print(`Restored ${lines.length} rows from ${name}, and compared every one.`);
}
