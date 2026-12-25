import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MigrationFiles } from '../migrations/history.ts';
import type { CommandResult, Run } from './commands.ts';
import { limits } from './limits.ts';

type Options = {
  repository: string;
  account: { accountId: string; token: string };
  /** Makes the configuration, given the folder that holds the migrations. */
  configure: (migrationsFolder: string) => object;
  run: Run;
  environment: Record<string, string>;
};

/** The three things that only Wrangler does. Its configuration exists only while it runs. */
export function createWrangler({ repository, account, configure, run, environment }: Options) {
  async function wrangler(
    args: readonly string[],
    minutes: number,
    files: { migrations?: MigrationFiles; secrets?: Record<string, string> } = {},
  ): Promise<CommandResult> {
    const folder = mkdtempSync(join(tmpdir(), 'counterfoil-deploy-'));
    try {
      const migrations = join(folder, 'migrations');
      mkdirSync(migrations);
      for (const [name, sql] of files.migrations ?? []) writeFileSync(join(migrations, name), sql);
      const config = join(folder, 'wrangler.json');
      const contents = JSON.stringify(configure(migrations));
      writeFileSync(config, contents, { mode: 0o600 });
      const secrets = join(folder, 'secrets.json');
      if (files.secrets) writeFileSync(secrets, JSON.stringify(files.secrets), { mode: 0o600 });

      return await run(
        join(repository, 'node_modules/.bin/wrangler'),
        [...args, '--config', config, ...(files.secrets ? ['--secrets-file', secrets] : [])],
        {
          cwd: repository,
          minutes,
          env: {
            ...environment,
            CLOUDFLARE_API_TOKEN: account.token,
            CLOUDFLARE_ACCOUNT_ID: account.accountId,
            WRANGLER_SEND_METRICS: 'false',
          },
        },
      );
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  return {
    /** Applies those that the database does not have yet, one at a time, and stops at a failure. */
    migrate: (migrations: MigrationFiles) =>
      wrangler(['d1', 'migrations', 'apply', 'DB', '--remote'], limits.migrate, { migrations }),
    /** `secrets` only for a Worker that has none. Those that it has are kept. */
    deploy: (message: string, secrets?: Record<string, string>) =>
      wrangler(['deploy', '--message', message], limits.upload, secrets ? { secrets } : {}),
    rollBack: (versionId: string, message: string) =>
      wrangler(['rollback', versionId, '--yes', '--message', message], limits.rollBack),
  };
}

export type Wrangler = ReturnType<typeof createWrangler>;
