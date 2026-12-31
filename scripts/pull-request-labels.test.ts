import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { git } from './migrations/history.ts';
import { labelsFor, readBase, readHead } from './pull-request-labels.ts';

const specification = readFileSync('SPEC.md', 'utf8');
const migrations = new Map([['0000_first.sql', 'CREATE TABLE a (id text);']]);
const productionBuild = readFileSync('scripts/production-build.test.ts', 'utf8');
const testScripts = readFileSync('package.json', 'utf8');
const viteConfig = readFileSync('vite.config.ts', 'utf8');
const before = { specification, migrations, productionBuild, testScripts, viteConfig };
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

const firstLoadTest = "test('the signed-in library needs no more JavaScript than its budget'";

test.for([
  ['skipped', firstLoadTest, firstLoadTest.replace('test(', 'test.skip(')],
  ['skipped with its group', "describe('in a browser'", "describe.skip('in a browser'"],
  ['commented out', `  ${firstLoadTest}`, `  /*\n  ${firstLoadTest}`],
  ['left out by another test alone', "test('robots may", "test.only('robots may"],
  ['ended early', 'const before = addresses.length;', 'return;'],
  ['measuring less', ".filter((path) => path.endsWith('.js'));", '.filter(() => false);'],
] as const)('a first-load test that is %s needs the owner', ([, from, to]) => {
  const changed = productionBuild.replace(from, to);
  expect(changed).not.toBe(productionBuild);

  expect(labelsFor(before, { ...before, productionBuild: changed })).toEqual(['needs-owner']);
});

test.for([
  ['the wait for the files', 'await expect.poll(() => inFlight.size).toBe(0);', 'return;'],
  ['what is waited for', "['script', 'stylesheet'].includes", "['stylesheet'].includes"],
  ['the style sheet limit', 'INITIAL_CSS_BYTES = 20_000;', 'INITIAL_CSS_BYTES = 30_000;'],
  ['the wait, renamed', /watchFetches/g, 'watchNothing'],
] as const)('a change to %s needs the owner', ([, from, to]) => {
  const changed = productionBuild.replace(from, to);
  expect(changed).not.toBe(productionBuild);

  expect(labelsFor(before, { ...before, productionBuild: changed })).toEqual(['needs-owner']);
});

test.for([
  [
    '"check:test": "vitest run --coverage"',
    '"check:test": "vitest run --coverage --project components"',
  ],
  ['"check:test": "vitest run --coverage"', '"test:check": "vitest run --coverage"'],
  ['"check": "pnpm messages && pnpm run --no-bail', '"check": "pnpm messages && true'],
] as const)('a change to how the tests are run, as to %s, needs the owner', ([from, to]) => {
  const changed = testScripts.replace(from, to);
  expect(changed).not.toBe(testScripts);

  expect(labelsFor(before, { ...before, testScripts: changed })).toEqual(['needs-owner']);
});

test.for(['check:types', 'check:lint', 'check:migrations', 'check:unused'])(
  'a change to the script %s needs the owner, and so does a new or removed check',
  (name) => {
    const { scripts, ...manifest } = JSON.parse(testScripts);
    const { [name]: command, ...others } = scripts;
    expect(command).toBeDefined();
    for (const changed of [
      { ...scripts, [name]: 'true' },
      others,
      { ...scripts, 'check:more': 'true' },
    ]) {
      const after = JSON.stringify({ ...manifest, scripts: changed });
      expect(labelsFor(before, { ...before, testScripts: after })).toEqual(['needs-owner']);
    }
  },
);

const configured = 'export default defineConfig(';

test.for([
  ['an object', `${configured}{ test: { exclude: ['scripts/**'] },`],
  ['quoted', `${configured}{ 'test': {},`],
  ['short', `${configured}{ test,`],
  ['set later', `config.test = {};\n${configured}`],
] as const)('a test key in vite.config.ts, written as %s, needs the owner', ([, text]) => {
  const changed = viteConfig.replace(configured, text);
  expect(changed).not.toBe(viteConfig);
  const withKey = { ...before, viteConfig: changed };

  expect(labelsFor(before, withKey)).toEqual(['needs-owner']);
  expect(labelsFor(withKey, before)).toEqual(['needs-owner']);
  expect(labelsFor(withKey, { ...before, viteConfig: `${changed}\n// more` })).toEqual([
    'needs-owner',
  ]);
});

test('an ordinary change to vite.config.ts gets no label', () => {
  const changed = viteConfig.replace('remoteBindings: false', 'remoteBindings: true');
  expect(changed).not.toBe(viteConfig);

  expect(labelsFor(before, { ...before, viteConfig: changed })).toEqual([]);
});

test('a change to another script or a dependency gets no label', () => {
  const changed = testScripts.replace('"test": "vitest"', '"test": "vitest --ui"');
  expect(changed).not.toBe(testScripts);

  expect(labelsFor(before, { ...before, testScripts: changed })).toEqual([]);
});

test.for(['## 12. ', '## 14. ', '## 18. '])(
  'a second heading "%s" cannot hide a change',
  (heading) => {
    const from = specification.indexOf(`\n${heading}`) + 1;
    const next = specification.indexOf('\n## ', from) + 1;
    const original = specification.slice(from, next || undefined);
    const changed = `${original}A new rule.\n`;
    const [start, end] = [
      specification.slice(0, from),
      specification.slice(from + original.length),
    ];

    for (const hidden of [start + original + changed + end, start + changed + original + end]) {
      expect(labelsFor(before, { ...before, specification: hidden })).toEqual(['needs-owner']);
    }
  },
);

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

test.for([
  'scripts/pull-request-labels.ts',
  'scripts/weekly-backup.ts',
  // It can leave any test out, the first-load one too.
  'vitest.config.ts',
])('%s is guarded, by its owner and by the label', (path) => {
  expect(readFileSync('.github/CODEOWNERS', 'utf8')).toContain(`\n/${path} @mooship\n`);
  const workflow = readFileSync('.github/workflows/pull-request.yml', 'utf8');
  const [, pattern = ''] = /grep -E '([^']+)' <<< "\$files"/.exec(workflow) ?? [];
  expect(path).toMatch(new RegExp(pattern));
  expect('scripts/pull-request-title.ts').not.toMatch(new RegExp(pattern));
});

test('the file of the first-load test has a code owner', () => {
  expect(readFileSync('.github/CODEOWNERS', 'utf8')).toMatch(
    /^\/scripts\/production-build\.test\.ts @mooship$/m,
  );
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
    writeFileSync(join(folder, 'package.json'), testScripts);
    writeFileSync(join(folder, 'vite.config.ts'), viteConfig);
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
