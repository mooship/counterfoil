import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git, type MigrationFiles } from '../migrations/history.ts';
import type { Run } from './commands.ts';
import { limits } from './limits.ts';
import { Stopped } from './stopped.ts';

/** The tests that use the app's own code on a migrated database. A test keeps this whole. */
export const databaseTests = [
  'scripts/storage',
  'scripts/sign-in',
  'scripts/connect',
  'scripts/mcp',
  'scripts/scheduled-wiring.test.ts',
];

/**
 * Tests among those that start a browser, which the job that deploys does not have. They say
 * nothing about the schema. A test keeps this whole. The files are the live commit's, so when one
 * is renamed, its old name has to stay here until the new one is live.
 */
export const browserTests = ['scripts/sign-in/browser.test.ts'];

/**
 * Runs the live commit's own tests on the schema that the new migrations make. Its code
 * goes on serving while they are applied, and comes back after a rollback. Code that
 * still uses a column or table that a migration drops fails here.
 */
export async function checkLiveCode(options: {
  repository: string;
  live: string;
  migrations: MigrationFiles;
  run: Run;
  environment: Record<string, string>;
  /** The end of what a program said, fit to be printed. */
  quote: (output: string) => string;
}): Promise<void> {
  const { repository, live, migrations, run, environment, quote } = options;
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-live-'));
  const copy = join(folder, 'live');
  try {
    git(repository, 'worktree', 'add', '--quiet', '--detach', copy, live);
    for (const [name, sql] of migrations) writeFileSync(join(copy, 'migrations', name), sql);
    // Vitest's own --exclude does nothing for a project that has its own list.
    for (const path of browserTests) rmSync(join(copy, path), { force: true });

    const tests = databaseTests.filter((path) => existsSync(join(copy, path)));
    if (tests.length === 0) throw new Stopped('The live commit has no tests that use a database.');
    for (const { args, minutes } of [
      { args: ['install', '--frozen-lockfile', '--ignore-scripts'], minutes: limits.liveInstall },
      {
        args: ['exec', 'vitest', 'run', '--project', 'node', ...tests],
        minutes: limits.liveTests,
      },
    ]) {
      const { ok, output } = await run('pnpm', args, { cwd: copy, env: environment, minutes });
      if (!ok) {
        throw new Stopped(
          `The live version (${live.slice(0, 7)}) does not work on the new schema, or its tests could not run. If this commit drops something, the commit that stopped using it has to be live first.\n\n${quote(output)}`,
        );
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
    git(repository, 'worktree', 'prune');
  }
}
