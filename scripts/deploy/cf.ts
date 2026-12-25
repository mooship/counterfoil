import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MigrationFiles } from '../migrations/history.ts';
import type { CommandResult, Run } from './commands.ts';
import { limits } from './limits.ts';

type Options = {
  repository: string;
  account: { accountId: string; token: string };
  run: Run;
  environment: Record<string, string>;
};

/** Cloudflare's code for going back to a version from before a secret was changed. */
const SECRET_HAS_CHANGED = 10220;

type Failure = { error?: { message?: string; errors?: { code?: number }[] } };

/** How `cf` ends when it fails: one line of JSON, after whatever it has said before. */
function failureIn(output: string): Failure['error'] {
  const line = output.split('\n').findLast((one) => one.startsWith('{"error":'));
  if (!line) return undefined;
  try {
    return (JSON.parse(line) as Failure).error;
  } catch {
    return undefined;
  }
}

/**
 * What may be said in public about why `cf` failed. The rest of its output shows the settings,
 * and cuts the long ones short, so that nothing could recognise and hide them afterwards. If
 * they differ from what somebody set by hand, it shows that too, and only the names are kept.
 */
export function reasonsIn(output: string): string {
  const lines = output.split('\n');
  const names = lines.flatMap((line) => /^│ +[-+] +(\w+):/.exec(line)?.[1] ?? []);
  const reasons = [
    ...lines.filter((line) => /^[▲■] /.test(line)),
    ...(names.length > 0 ? [`Different: ${[...new Set(names)].join(', ')}.`] : []),
    failureIn(output)?.message ?? 'cf did not say why it failed.',
  ];
  return reasons.join('\n');
}

/**
 * `cf` only warns if it cannot set what belongs to no version, such as what is logged. Just the
 * first line of a warning is kept, because the rest can show settings.
 */
const warningsIn = (output: string) =>
  output
    .split('\n')
    .filter((line) => line.startsWith('▲ '))
    .join('\n');

/** The three things that only `cf` does, each in a private folder that exists only meanwhile. */
export function createCf({ repository, account, run, environment }: Options) {
  async function cf(
    args: readonly string[],
    minutes: number,
    prepare: (folder: string) => void = () => {},
  ): Promise<CommandResult & { codes: (number | undefined)[] }> {
    const folder = mkdtempSync(join(tmpdir(), 'counterfoil-deploy-'));
    try {
      prepare(folder);
      const { ok, output } = await run(join(repository, 'node_modules/.bin/cf'), args, {
        cwd: folder,
        minutes,
        env: {
          ...environment,
          // Whatever it writes down for itself goes with the folder, and it finds no other login.
          HOME: folder,
          CLOUDFLARE_API_TOKEN: account.token,
          CLOUDFLARE_ACCOUNT_ID: account.accountId,
          DO_NOT_TRACK: '1',
        },
      });
      const codes = failureIn(output)?.errors?.map(({ code }) => code) ?? [];
      return { ok, output: ok ? warningsIn(output) : reasonsIn(output), codes };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  return {
    /** Applies those that the database does not have yet, one at a time, and stops at a failure. */
    migrate: (databaseId: string, migrations: MigrationFiles): Promise<CommandResult> =>
      cf(
        ['d1', 'migrations', 'apply', databaseId, '--dir', 'migrations'],
        limits.migrate,
        (folder) => {
          mkdirSync(join(folder, 'migrations'));
          for (const [name, sql] of migrations) {
            writeFileSync(join(folder, 'migrations', name), sql);
          }
        },
      ),

    /**
     * Puts live what `writeOutput` puts into a folder. `secrets` only for a Worker that has none.
     * Those that it has are kept, and Cloudflare refuses the upload if one is missing. It never
     * makes a database or storage. Without `--force`, `cf` also stops if somebody has changed
     * the Worker by hand since, in a way that this would undo, or has split the traffic.
     */
    deploy: (
      writeOutput: (folder: string) => void,
      message: string,
      secrets?: Record<string, string>,
    ): Promise<CommandResult> =>
      cf(
        [
          ...['deploy', '--prebuilt', '--no-provision', '--message', message],
          ...(secrets ? ['--secrets-file', 'secrets.json'] : []),
        ],
        limits.upload,
        (folder) => {
          writeOutput(folder);
          if (secrets) {
            writeFileSync(join(folder, 'secrets.json'), JSON.stringify(secrets), { mode: 0o600 });
          }
        },
      ),

    /**
     * Cloudflare refuses at first if a secret has changed since that version, because the older
     * one comes back with it. This goes back all the same, but only then, and says so. The
     * version that serves has failed its checks, which is worse: SETUP_TOKEN is the only secret,
     * one that was used never works again, and one that was not opens nothing while there is a
     * passkey, unless the owner has reopened setup in the last 15 minutes.
     */
    async rollBack(
      worker: string,
      versionId: string,
      message: string,
    ): Promise<CommandResult & { withOlderSecrets: boolean }> {
      const body = JSON.stringify({
        strategy: 'percentage',
        versions: [{ version_id: versionId, percentage: 100 }],
        annotations: { 'workers/message': message },
      });
      const args = ['workers', 'deployments', 'create', '--worker', worker, '--body', body];
      const first = await cf(args, limits.rollBack / 2);
      if (first.ok || !first.codes.includes(SECRET_HAS_CHANGED)) {
        return { ...first, withOlderSecrets: false };
      }
      const second = await cf([...args, '--bypass-deployment-checks'], limits.rollBack / 2);
      return { ...second, withOlderSecrets: second.ok };
    },
  };
}

export type Cf = ReturnType<typeof createCf>;
