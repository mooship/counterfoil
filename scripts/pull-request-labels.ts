import { appendFileSync, existsSync, readFileSync } from 'node:fs';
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

const PRODUCTION_BUILD = 'scripts/production-build.test.ts';

/**
 * The lines of a test that name the first-load limit, a performance budget: what it is set to,
 * and what is compared with it.
 */
function firstLoadLimit(test: string): string {
  return test
    .split('\n')
    .filter((line) => line.includes('INITIAL_JAVASCRIPT_BYTES'))
    .join('\n');
}

type Version = { specification: string; migrations: MigrationFiles; productionBuild: string };

/** The labels that need more than the names of the changed files to decide. */
export function labelsFor(before: Version, after: Version): string[] {
  const limit = firstLoadLimit(after.productionBuild);
  const changesGuardrail = [
    ...guardedSections.map((number) => [
      section(before.specification, number),
      section(after.specification, number),
    ]),
    [firstLoadLimit(before.productionBuild), limit || undefined],
    // What is guarded and cannot be found was renamed or removed, or this script is out of date.
  ].some(([was, is]) => is === undefined || is !== was);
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
    productionBuild: show(PRODUCTION_BUILD),
    migrations: new Map(names.map((path) => [path.slice('migrations/'.length), show(path)])),
  };
}

export function readHead(repository: string): Version {
  const build = join(repository, PRODUCTION_BUILD);
  return {
    specification: readFileSync(join(repository, 'SPEC.md'), 'utf8'),
    // Removing the file must not stop the other labels from being found.
    productionBuild: existsSync(build) ? readFileSync(build, 'utf8') : '',
    migrations: readMigrations(join(repository, 'migrations')),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const labels = labelsFor(readBase('.'), readHead('.')).join(' ');
  process.stdout.write(`Labels: ${labels || 'none'}\n`);
  if (process.env['GITHUB_OUTPUT'])
    appendFileSync(process.env['GITHUB_OUTPUT'], `labels=${labels}\n`);
}
