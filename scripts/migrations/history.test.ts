import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { fetchMain, git, historyProblems, readMigrations } from './history.ts';

const files = (names: Record<string, string>) => new Map(Object.entries(names));
const onMain = files({ '0000_first.sql': 'one', '0001_second.sql': 'two' });

test('new migrations after those on main are accepted', () => {
  expect(
    historyProblems(onMain, files({ ...Object.fromEntries(onMain), '0002_third.sql': '' })),
  ).toEqual([]);
  expect(historyProblems(new Map(), onMain)).toEqual([]);
  expect(historyProblems(onMain, onMain)).toEqual([]);
});

test('a migration on main cannot be edited', () => {
  expect(
    historyProblems(onMain, files({ '0000_first.sql': 'one', '0001_second.sql': 'two ' })),
  ).toEqual([expect.stringContaining('0001_second.sql is already on main, so it cannot change')]);
});

test('a migration on main cannot be deleted', () => {
  expect(historyProblems(onMain, files({ '0000_first.sql': 'one' }))).toEqual([
    expect.stringContaining('0001_second.sql is on main but not here'),
  ]);
});

test('a migration on main cannot be renamed', () => {
  const problems = historyProblems(
    onMain,
    files({ '0000_first.sql': 'one', '0001_renamed.sql': 'two' }),
  );

  expect(problems).toContainEqual(
    expect.stringContaining('0001_second.sql is on main but not here'),
  );
});

test('two migrations cannot share a number', () => {
  expect(historyProblems(new Map(), files({ '0001_a.sql': '', '0001_b.sql': '' }))).toEqual([
    '0001_a.sql and 0001_b.sql share the number 0001.',
  ]);
});

test('a new migration cannot come before one on main, because a real database would run it last', () => {
  const later = files({ '0005_later.sql': '' });

  expect(historyProblems(later, files({ '0005_later.sql': '', '0004_late.sql': '' }))).toEqual([
    expect.stringContaining('0004_late.sql must have a higher number than 0005_later.sql'),
  ]);
});

test.for(['first.sql', '1_first.sql', '0001.sql'])('%s is not numbered properly', (name) => {
  expect(historyProblems(new Map(), files({ [name]: '' }))).toEqual([
    `${name} must start with a number of four digits and an underscore.`,
  ]);
});

let folder: string;
let upstream: string;

function commit(contents: Record<string, string>) {
  for (const [name, text] of Object.entries(contents)) {
    mkdirSync(dirname(join(upstream, name)), { recursive: true });
    writeFileSync(join(upstream, name), text);
  }
  git(upstream, 'add', '.');
  git(
    upstream,
    ...['-c', 'user.name=Example', '-c', 'user.email=example@example.com'],
    ...['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'],
    ...['commit', '--quiet', '-m', 'example'],
  );
}

function clone(...options: string[]): string {
  const path = join(folder, 'clone');
  git(folder, 'clone', '--quiet', ...options, `file://${upstream}`, path);
  return path;
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'counterfoil-history-'));
  upstream = join(folder, 'upstream');
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', upstream]);
  commit({ 'README.md': 'Example' });
});

afterEach(() => rmSync(folder, { recursive: true }));

test('main may have no migrations yet', () => {
  expect(fetchMain(clone())).toEqual({ migrations: new Map(), seed: '' });
});

test('a shallow clone fetches what is on main now, and stays shallow', () => {
  const path = clone('--depth=1');
  commit({
    'migrations/0000_first.sql': 'one\n',
    'migrations/meta/0000_snapshot.json': '{}',
    'scripts/migrations/seed.sql': 'seed\n',
  });

  expect(fetchMain(path)).toEqual({
    migrations: files({ '0000_first.sql': 'one\n' }),
    seed: 'seed\n',
  });
  expect(git(path, 'rev-list', '--count', 'origin/main').trim()).toBe('1');
});

test('a full clone keeps its history', () => {
  commit({ 'README.md': 'Changed' });

  const path = clone();
  fetchMain(path);

  expect(git(path, 'rev-parse', '--is-shallow-repository').trim()).toBe('false');
  expect(git(path, 'rev-list', '--count', 'origin/main').trim()).toBe('2');
});

test('it fails clearly when main cannot be fetched', () => {
  const path = clone();
  git(path, 'remote', 'set-url', 'origin', `file://${join(folder, 'missing')}`);

  expect(() => fetchMain(path)).toThrow('Could not fetch main from origin');
});

test('only the SQL files in the folder are migrations', () => {
  commit({ 'migrations/0000_first.sql': 'one', 'migrations/meta/_journal.json': '{}' });

  expect(readMigrations(join(upstream, 'migrations'))).toEqual(files({ '0000_first.sql': 'one' }));
});
