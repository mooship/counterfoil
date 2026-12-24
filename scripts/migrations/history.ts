import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The SQL of each migration by file name, in the order they run. */
export type MigrationFiles = ReadonlyMap<string, string>;

const isMigration = (path: string) => /^[^/]+\.sql$/.test(path);

export function readMigrations(folder: string): MigrationFiles {
  const names = readdirSync(folder).filter(isMigration).sort();
  return new Map(names.map((name) => [name, readFileSync(join(folder, name), 'utf8')]));
}

export function git(folder: string, ...args: string[]): string {
  // Git sets these when it runs a hook, and they would point at another repository.
  const environment = Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'));
  return execFileSync('git', args, {
    cwd: folder,
    encoding: 'utf8',
    env: { ...Object.fromEntries(environment), GIT_TERMINAL_PROMPT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** The migrations on main now, with the invented rows that fit their schema. */
export function fetchMain(repository: string): { migrations: MigrationFiles; seed: string } {
  const isShallow = git(repository, 'rev-parse', '--is-shallow-repository').trim() === 'true';
  try {
    git(
      repository,
      'fetch',
      '--quiet',
      '--no-tags',
      // Only where history is cut short already, because this would cut a full clone short too.
      ...(isShallow ? ['--depth=1'] : []),
      'origin',
      '+refs/heads/main:refs/remotes/origin/main',
    );
  } catch (cause) {
    throw new Error(
      'Could not fetch main from origin, so nothing shows whether its migrations changed. Check the network and the remote.',
      { cause },
    );
  }

  const read = (path: string) => git(repository, 'show', `origin/main:${path}`);
  const list = (path: string) =>
    git(repository, 'ls-tree', '--name-only', '-z', 'origin/main', path)
      .split('\0')
      .filter(Boolean);

  const names = list('migrations/')
    .map((path) => path.slice('migrations/'.length))
    .filter(isMigration)
    .sort();
  const [seedPath] = list('scripts/migrations/seed.sql');
  return {
    migrations: new Map(names.map((name) => [name, read(`migrations/${name}`)])),
    seed: seedPath ? read(seedPath) : '',
  };
}

export function historyProblems(onMain: MigrationFiles, here: MigrationFiles): string[] {
  const problems: string[] = [];

  for (const [name, sql] of onMain) {
    if (!here.has(name)) {
      problems.push(
        `${name} is on main but not here. Bring main into this branch, or restore the file: a migration on main cannot be renamed or deleted.`,
      );
    } else if (here.get(name) !== sql) {
      problems.push(
        `${name} is already on main, so it cannot change. Restore it and add a new migration.`,
      );
    }
  }

  const lastOnMain = [...onMain.keys()].at(-1);
  const byNumber = new Map<string, string>();
  for (const name of here.keys()) {
    // Always four digits, so that every tool sorts them the same way.
    const [number] = /^\d{4}(?=_)/.exec(name) ?? [];
    if (!number) {
      problems.push(`${name} must start with a number of four digits and an underscore.`);
      continue;
    }
    const other = byNumber.get(number);
    if (other) problems.push(`${other} and ${name} share the number ${number}.`);
    byNumber.set(number, name);

    if (lastOnMain && !onMain.has(name) && number < lastOnMain.slice(0, 4)) {
      problems.push(
        `${name} must have a higher number than ${lastOnMain}, because a database that already has main's migrations would run it last.`,
      );
    }
  }
  return problems;
}
