import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findDestructiveSql } from './migrations/destructive-sql.ts';
import { git, type MigrationFiles, readMigrations } from './migrations/history.ts';

/** Performance budgets, security, and how the work is done (SPEC.md 18.4). */
const guardedSections = [12, 14, 18];

/** A section of the specification, from its heading to the next of the same level. */
function section(specification: string, number: number): string | undefined {
  return specification.split(/^(?=## )/m).find((text) => text.startsWith(`## ${number}. `));
}

type Version = { specification: string; migrations: MigrationFiles };

/** The labels that need more than the names of the changed files to decide. */
export function labelsFor(before: Version, after: Version): string[] {
  const changesGuardrail = guardedSections.some((number) => {
    const text = section(after.specification, number);
    // A guarded section that cannot be found was renamed or removed, or this script is out of date.
    return text === undefined || text !== section(before.specification, number);
  });
  const destroys = [...after.migrations].some(
    ([name, sql]) => before.migrations.get(name) !== sql && findDestructiveSql(sql).length > 0,
  );
  return [...(changesGuardrail ? ['needs-owner'] : []), ...(destroys ? ['destructive-sql'] : [])];
}

/** The version that the pull request would be merged into: the first parent of the merge commit. */
export function readBase(repository: string): Version {
  const show = (path: string) => git(repository, 'show', `HEAD^1:${path}`);
  const names = git(repository, 'ls-tree', '--name-only', '-z', 'HEAD^1', 'migrations/')
    .split('\0')
    .filter((path) => path.endsWith('.sql'));
  return {
    specification: show('SPEC.md'),
    migrations: new Map(names.map((path) => [path.slice('migrations/'.length), show(path)])),
  };
}

export function readHead(repository: string): Version {
  return {
    specification: readFileSync(join(repository, 'SPEC.md'), 'utf8'),
    migrations: readMigrations(join(repository, 'migrations')),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const labels = labelsFor(readBase('.'), readHead('.')).join(' ');
  process.stdout.write(`Labels: ${labels || 'none'}\n`);
  if (process.env['GITHUB_OUTPUT'])
    appendFileSync(process.env['GITHUB_OUTPUT'], `labels=${labels}\n`);
}
