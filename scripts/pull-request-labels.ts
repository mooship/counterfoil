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

/** Without the comments that start a line, so that what they name does not count. */
const withoutComments = (source: string) =>
  source.replace(/^[ \t]*(\/\*[\s\S]*?\*\/|\/\/.*$)/gm, '');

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

/** The function that says when all that the test counts has been fetched. */
function watcher(lines: string[]): string[] {
  const start = lines.findIndex((line) => line.startsWith('function watchFetches('));
  const end = lines.findIndex((line, at) => at > start && line === '}');
  return start < 0 ? [] : lines.slice(start, end + 1);
}

/**
 * What holds the first load to its limits, performance budgets: the whole of its test, the groups
 * that it is in, what waits for the files, the lines that name the limits, and any `.only`,
 * which would leave it out.
 */
function firstLoadCheck(source: string): string | undefined {
  // A test that is commented out must not be found.
  const lines = withoutComments(source).split('\n');
  const tests = lines.flatMap((line, at) =>
    line.includes(FIRST_LOAD_TEST) ? testAround(lines, at) : [],
  );
  const waits = watcher(lines);
  if (tests.length === 0 || waits.length === 0) return undefined;
  const others = lines.filter((line) =>
    /INITIAL_(JAVASCRIPT|CSS)_BYTES|\b(test|it|describe)(\.\w+)*\.only\b/.test(line),
  );
  return [...others, ...waits, ...tests].join('\n');
}

/**
 * The configuration of Vitest takes in that of Vite, where a `test` key can leave a test out. So
 * once the word is there, any change to the file counts, and until then none does.
 */
const viteTests = (config: string) => (/\btest\b/.test(withoutComments(config)) ? config : '');

/** The commands that run the tests, which can leave one out as well as the configuration can. */
function testCommands(manifest: string): string | undefined {
  const { scripts = {} } = JSON.parse(manifest) as { scripts?: Record<string, string> };
  if (!(scripts['check'] && scripts['check:test'])) return undefined;
  return JSON.stringify(
    Object.entries(scripts)
      .filter(([name]) => name === 'check' || name.startsWith('check:'))
      .sort(([one], [other]) => one.localeCompare(other)),
  );
}

type Version = {
  specification: string;
  migrations: MigrationFiles;
  productionBuild: string;
  /** `package.json`. */
  testScripts: string;
  /** `vite.config.ts`. */
  viteConfig: string;
};

/** The labels that need more than the names of the changed files to decide. */
export function labelsFor(before: Version, after: Version): string[] {
  const changesGuardrail = [
    ...guardedSections.map((number) => [
      section(before.specification, number),
      section(after.specification, number),
    ]),
    [firstLoadCheck(before.productionBuild), firstLoadCheck(after.productionBuild)],
    [testCommands(before.testScripts), testCommands(after.testScripts)],
    [viteTests(before.viteConfig), viteTests(after.viteConfig)],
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
    testScripts: show('package.json'),
    viteConfig: show('vite.config.ts'),
    migrations: new Map(names.map((path) => [path.slice('migrations/'.length), show(path)])),
  };
}

export function readHead(repository: string): Version {
  const build = join(repository, PRODUCTION_BUILD);
  const vite = join(repository, 'vite.config.ts');
  return {
    specification: readFileSync(join(repository, 'SPEC.md'), 'utf8'),
    // Removing the file must not stop the other labels from being found.
    productionBuild: existsSync(build) ? readFileSync(build, 'utf8') : '',
    testScripts: readFileSync(join(repository, 'package.json'), 'utf8'),
    // Removing it takes a change to vitest.config.ts, which is labelled by its name.
    viteConfig: existsSync(vite) ? readFileSync(vite, 'utf8') : '',
    migrations: readMigrations(join(repository, 'migrations')),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const labels = labelsFor(readBase('.'), readHead('.')).join(' ');
  process.stdout.write(`Labels: ${labels || 'none'}\n`);
  if (process.env['GITHUB_OUTPUT'])
    appendFileSync(process.env['GITHUB_OUTPUT'], `labels=${labels}\n`);
}
