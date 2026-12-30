import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { git } from './migrations/history.ts';
import { labelsFor, readBase, readHead } from './pull-request-labels.ts';

const specification = readFileSync('SPEC.md', 'utf8');
const migrations = new Map([['0000_first.sql', 'CREATE TABLE a (id text);']]);
const productionBuild = readFileSync('scripts/production-build.test.ts', 'utf8');
const before = { specification, migrations, productionBuild };
const withMigration = (sql: string) => ({
  ...before,
  migrations: new Map([...migrations, ['0001_second.sql', sql]]),
});

test('an ordinary change to the specification or the migrations gets no label', () => {
  expect(labelsFor(before, before)).toEqual([]);
  expect(
    labelsFor(before, {
      ...before,
      specification: specification.replace('### 4.5 Tables', '### 4.5 All tables'),
    }),
  ).toEqual([]);
  expect(labelsFor(before, withMigration('ALTER TABLE a ADD COLUMN b text;'))).toEqual([]);
});

test.for(['## 12. ', '## 14. ', '## 18. '])(
  'a change to section "%s" needs the owner',
  (heading) => {
    expect(specification.split(`\n${heading}`)).toHaveLength(2);
    const [start = '', rest = ''] = specification.split(`\n${heading}`);
    const [title, ...lines] = rest.split('\n');

    for (const changed of [
      [start, [title, 'A new rule.', ...lines].join('\n')].join(`\n${heading}`),
      // Renumbered, so nothing would be watching it any more.
      [start, rest].join('\n## 99. '),
    ]) {
      expect(labelsFor(before, { ...before, specification: changed })).toEqual(['needs-owner']);
    }
  },
);

test.for([
  ['raised', 'INITIAL_JAVASCRIPT_BYTES = 150_000;', 'INITIAL_JAVASCRIPT_BYTES = 200_000;'],
  ['renamed', /INITIAL_JAVASCRIPT_BYTES/g, 'LIMIT'],
  ['loosened', '(INITIAL_JAVASCRIPT_BYTES)', '(INITIAL_JAVASCRIPT_BYTES * 2)'],
] as const)('a first-load limit that is %s needs the owner', ([, from, to]) => {
  const changed = productionBuild.replace(from, to);
  expect(changed).not.toBe(productionBuild);

  expect(labelsFor(before, { ...before, productionBuild: changed })).toEqual(['needs-owner']);
});

test('a first-load limit that cannot be found needs the owner, but other tests there do not', () => {
  const gone = { ...before, productionBuild: '' };
  expect(labelsFor(gone, gone)).toEqual(['needs-owner']);
  expect(
    labelsFor(before, {
      ...before,
      productionBuild: `${productionBuild}\ntest('more', () => {});`,
    }),
  ).toEqual([]);
});

test('new destructive SQL is labelled, but not what is already on main', () => {
  const after = withMigration('DROP TABLE a;');

  expect(labelsFor(before, after)).toEqual(['destructive-sql']);
  expect(labelsFor(after, after)).toEqual([]);
});

test('the specification has a code owner, like the other guardrails', () => {
  expect(readFileSync('.github/CODEOWNERS', 'utf8')).toMatch(/^\/SPEC\.md @mooship$/m);
});

test('compares a merge commit with the branch it would be merged into', () => {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-labels-'));
  const commit = (message: string) => {
    git(folder, 'add', '.');
    git(
      folder,
      ...['-c', 'user.name=Example', '-c', 'user.email=example@example.com'],
      ...['-c', 'commit.gpgsign=false', 'commit', '--quiet', '--message', message],
    );
  };
  try {
    git(folder, 'init', '--quiet', '--initial-branch=main');
    mkdirSync(join(folder, 'migrations'));
    writeFileSync(join(folder, 'SPEC.md'), specification);
    mkdirSync(join(folder, 'scripts'));
    writeFileSync(join(folder, 'scripts/production-build.test.ts'), productionBuild);
    writeFileSync(join(folder, 'migrations/0000_first.sql'), 'CREATE TABLE a (id text);');
    commit('main');
    writeFileSync(join(folder, 'migrations/0001_second.sql'), 'DELETE FROM a;');
    commit('change');

    expect([...readBase(folder).migrations.keys()]).toEqual(['0000_first.sql']);
    expect(labelsFor(readBase(folder), readHead(folder))).toEqual(['destructive-sql']);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
