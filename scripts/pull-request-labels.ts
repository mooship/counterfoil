import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findDestructiveSql } from './migrations/destructive-sql.ts';
import { git, type MigrationFiles, readMigrations } from './migrations/history.ts';

/** Performance budgets, security, and how the work is done (SPEC.md 18.4). */
const guardedSections = [12, 14, 18];

/**
 * A section of the specification, from its heading to the next of the same level. Every one that
 * has the heading, so that a second one cannot stand in for the first.
 */
function section(specification: string, number: number): string | undefined {
  const parts = specification.split(/^(?=## )/m);
  return parts.filter((text) => text.startsWith(`## ${number}. `)).join('') || undefined;
}

const PRODUCTION_BUILD = 'scripts/production-build.test.ts';

const FIRST_LOAD_TEST = 'the signed-in library needs no more JavaScript than its budget';

const indentOf = (line: string) => line.length - line.trimStart().length;

/** The test that starts on or above the line at `titled`, and the lines that open what it is in. */
function testAround(lines: string[], titled: number): string[] {
  const start = lines.findLastIndex((line, at) => at <= titled && /^\s*(test|it)\b/.test(line));
  let indent = indentOf(lines[start] ?? '');
  const end = lines.findIndex(
    (line, at) => at > start && indentOf(line) === indent && line.trimStart().startsWith('}'),
  );
  const around: string[] = [];
  for (let at = start - 1; at >= 0 && indent > 0; at -= 1) {
    const line = lines[at] ?? '';
    if (line.trim() && indentOf(line) < indent) {
      around.unshift(line);
      indent = indentOf(line);
    }
  }
  return [...around, ...lines.slice(start, end + 1)];
}

/**
 * What holds the first load to its limit, a performance budget: the whole of its test, the groups
 * that it is in, the lines that name the limit, and any `.only`, which would leave it out.
 */
function firstLoadCheck(source: string): string | undefined {
  // Without the comments that start a line, so that a test that is commented out is not found.
  const lines = source.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '').split('\n');
  const tests = lines.flatMap((line, at) =>
    line.includes(FIRST_LOAD_TEST) ? testAround(lines, at) : [],
  );
  if (tests.length === 0) return undefined;
  const others = lines.filter((line) =>
    /INITIAL_JAVASCRIPT_BYTES|\b(test|it|describe)(\.\w+)*\.only\b/.test(line),
  );
  return [...others, ...tests].join('\n');
}

type Version = { specification: string; migrations: MigrationFiles; productionBuild: string };

/** The labels that need more than the names of the changed files to decide. */
export function labelsFor(before: Version, after: Version): string[] {
  const changesGuardrail = [
    ...guardedSections.map((number) => [
      section(before.specification, number),
      section(after.specification, number),
    ]),
    [firstLoadCheck(before.productionBuild), firstLoadCheck(after.productionBuild)],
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
