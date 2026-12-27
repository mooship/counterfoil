import { existsSync, globSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { securityHeaders } from '#api/security-headers.ts';
import configuration from '../../cloudflare.config.ts';
import { git, readMigrations } from '../migrations/history.ts';
import { reasonsIn } from './cf.ts';
import { siteProblems, waitForSite } from './check-site.ts';
import { createCloudflare } from './cloudflare.ts';
import { plainEnvironment, type Run, run } from './commands.ts';
import { browserTests, checkLiveCode, databaseTests } from './live-tests.ts';
import { readLiveVersion } from './live-version.ts';
import { fillIn, type WorkerConfig } from './output.ts';
import { canAffectApp } from './plan.ts';
import { createRedactor } from './redact.ts';
import { environment, secrets } from './rehearsal.ts';
import { readSettings, type Settings, settingsFingerprint } from './settings.ts';

const settings = environment as Settings;

const built = {
  ...configuration.worker,
  env: { ...configuration.worker.env, WEB_ANALYTICS: { type: 'text', value: 'off' } },
} as unknown as WorkerConfig;

test('the settings take the place of the placeholders, and secrets stay out', () => {
  const config = fillIn(built, settings);

  expect(config).toMatchObject({
    name: 'counterfoil',
    workersDev: false,
    previewUrls: false,
    domains: ['stubs.example'],
    env: {
      DB: { type: 'd1', id: secrets.D1_DATABASE_ID },
      OAUTH_KV: { type: 'kv', id: secrets.OAUTH_KV_ID },
      TIME_ZONE: { type: 'text', value: 'Europe/London' },
      PUBLIC_ORIGIN: { type: 'text', value: 'https://stubs.example' },
      SETUP_TOKEN: { type: 'secret' },
    },
  });
  const text = JSON.stringify(config);
  expect(text).not.toMatch(/0{32}|0{8}-0{4}/);
  for (const name of ['SETUP_TOKEN', 'CLOUDFLARE_API_TOKEN', 'BACKUPS_KV_ID'] as const) {
    expect(text).not.toContain(secrets[name]);
  }
});

test.for([
  ['with other analytics', { WEB_ANALYTICS: { type: 'text', value: 'on' } }, 'WEB_ANALYTICS'],
  ['without being told about them', { WEB_ANALYTICS: { type: 'secret' } }, 'WEB_ANALYTICS'],
  ['with a secret that nobody sends', { OTHER: { type: 'secret' } }, 'SETUP_TOKEN, OTHER'],
  ['without its secret', { SETUP_TOKEN: { type: 'text', value: '' } }, 'only secret'],
  ['without a database', { DB: { type: 'text', value: '' } }, 'lost its database'],
] as const)('an app that was built %s never goes live', ([, change, message]) => {
  expect(() => fillIn({ ...built, env: { ...built.env, ...change } }, settings)).toThrow(message);
});

test('analytics are off unless they are turned on', () => {
  for (const WEB_ANALYTICS of [undefined, '']) {
    const result = readSettings({ ...environment, WEB_ANALYTICS });
    expect(result).toMatchObject({ state: 'ready', settings: { WEB_ANALYTICS: 'off' } });
  }
});

test.for([
  ['PUBLIC_ORIGIN', 'http://localhost'],
  ['PUBLIC_ORIGIN', 'https://stubs.example/'],
  ['SETUP_TOKEN', 'one that somebody thought up'],
  ['BACKUPS_KV_ID', secrets.OAUTH_KV_ID],
  ['CLOUDFLARE_ACCOUNT_ID', 'owner@example.com'],
  ['TIME_ZONE', 'London'],
  ['EXTRA_REDIRECT_URIS', 'http://app.example/'],
] as const)('a wrong %s is named, and its value is not', ([name, value]) => {
  expect(readSettings({ ...environment, [name]: value })).toEqual({
    state: 'invalid',
    names: [name],
  });
});

test('addresses that more apps may return to are optional, and reach the Worker', () => {
  const { EXTRA_REDIRECT_URIS: _, ...without } = environment;
  const result = readSettings(without);
  expect(result).toMatchObject({ state: 'ready', settings: { EXTRA_REDIRECT_URIS: '' } });

  expect(fillIn(built, settings).env['EXTRA_REDIRECT_URIS']).toEqual({
    type: 'text',
    value: secrets.EXTRA_REDIRECT_URIS,
  });
  const more = { ...settings, EXTRA_REDIRECT_URIS: 'https://third.example/' };
  expect(settingsFingerprint(more)).not.toBe(settingsFingerprint(settings));
});

test('the fingerprint changes with what the Worker gets, and with nothing else', () => {
  const now = settingsFingerprint(settings);
  expect(settingsFingerprint({ ...settings, INSTANCE_NAME: 'Other' })).not.toBe(now);
  expect(settingsFingerprint({ ...settings, SETUP_TOKEN: 'other' })).toBe(now);
});

test('private values are hidden in every form, and what the owner needs is not', () => {
  const redact = createRedactor(['https://a.example', 'a.example', 'quote"d', '']);

  expect(redact('at https://a.example, a.example and quote\\"d')).toBe(
    'at [private], [private] and [private]',
  );
  expect(redact(`x ${encodeURIComponent('https://a.example')} y`)).toBe('x [private] y');
  expect(redact(`${secrets.OAUTH_KV_ID} ${secrets.D1_DATABASE_ID} me@b.example 192.0.2.1`)).toBe(
    '[private] [private] [private] [private]',
  );
  expect(redact('HTTPS://A.Example')).toBe('[private]');
  const awkward = String.raw`a+b/c-d$(e)[f]{g}|h^i\j?k*.é`;
  expect(createRedactor([awkward])(`x ${awkward} y`)).toBe('x [private] y');
  expect(createRedactor(['a.b'])('axb')).toBe('axb');
  expect(redact('│ see https://a.ex   │\n│ ample for more │')).toBe('│ see [private] for more │');
  expect(redact('\u001b[31ma.\u001b[0mexample')).toBe('[private]');
  const useful = `bookmark 00000085-0000024c-00004c6d-${'8e61117b'.repeat(4)}, commit ${'ab12'.repeat(10)}`;
  expect(redact(useful)).toBe(useful);
});

test.for([
  ['docs/deploying.md', false],
  ['src/client/app.test.tsx', false],
  ['.github/workflows/ci.yml', false],
  ['migrations/meta/_journal.json', false],
  ['migrations/0006_note.sql', true],
  ['pnpm-lock.yaml', true],
  ['cloudflare.config.ts', true],
  ['public/_headers', true],
  ['something-new', true],
] as const)('a change to %s can affect the app: %s', ([path, expected]) => {
  expect(canAffectApp(path)).toBe(expected);
});

describe('Cloudflare', () => {
  const account = { accountId: 'account', token: 'token' };
  const answering = (...answers: (() => Response)[]) => {
    const waits: number[] = [];
    const fetch = async () => {
      const answer = answers.shift();
      if (!answer) throw new Error('Too many questions');
      return answer();
    };
    const wait = async (milliseconds: number) => {
      waits.push(milliseconds);
    };
    return { cloudflare: createCloudflare(account, { fetch, wait }), waits };
  };
  const ok = (result: unknown, info?: object) => () =>
    Response.json({ success: true, result, result_info: info });

  test('is asked again when it is busy or cannot be reached, but not for ever', async () => {
    const busy = () => new Response('', { status: 503 });
    const { cloudflare, waits } = answering(
      busy,
      () => {
        throw new Error('No connection');
      },
      ok({ bookmark: 'found' }),
    );
    expect(await cloudflare.database('id').bookmark()).toBe('found');
    expect(waits).toEqual([2_000, 4_000]);

    const never = answering(busy, busy, busy, busy);
    await expect(never.cloudflare.database('id').bookmark()).rejects.toThrow('(503)');
  });

  test('gives a long list of keys page by page', async () => {
    const { cloudflare } = answering(
      ok([{ name: 'a' }], { cursor: 'next' }),
      ok([{ name: 'b' }], { cursor: '' }),
    );
    expect(await cloudflare.storage('id').list('')).toEqual(['a', 'b']);
  });

  test('must not be splitting the traffic between two versions', async () => {
    const versions = [
      { version_id: '1', percentage: 50 },
      { version_id: '2', percentage: 50 },
    ];
    const { cloudflare } = answering(ok({ deployments: [{ versions }] }));
    await expect(readLiveVersion(cloudflare, 'worker')).rejects.toThrow('Two versions');
  });
});

test.each([
  ['the setting of the owner’s domain', 'max-age=31536000; includeSubDomains; preload', []],
  ['a longer time', 'max-age=63072000', []],
  ['another order', 'includeSubDomains; max-age=31536000', []],
  ['a short time', 'max-age=86400', ['/healthz lacks Strict-Transport-Security']],
  ['one that is switched off', 'max-age=0', ['/healthz lacks Strict-Transport-Security']],
  ['no time', 'includeSubDomains', ['/healthz lacks Strict-Transport-Security']],
])('browsers must keep to HTTPS for a year or more: %s', async (_, header, expected) => {
  const headers = { ...securityHeaders, 'Strict-Transport-Security': header };
  const answer = async () => Response.json({ status: 'ok' }, { headers });
  const problems = await siteProblems(answer, 'https://stubs.example', []);
  expect(problems.filter((problem) => problem.startsWith('/healthz'))).toEqual(expected);
});

test('the checks after going live need two passes in a row, and end in time', async () => {
  const clock = () => {
    let time = 0;
    const wait = async (milliseconds: number) => {
      time += milliseconds;
    };
    return { now: () => new Date(time), wait };
  };
  const answers = [['a'], [], ['b'], [], []];
  expect(await waitForSite(async () => answers.shift() ?? ['c'], clock(), 1)).toEqual([]);
  let looks = 0;
  const turns = async () => (looks++ % 2 === 0 ? [] : ['b']);
  expect(await waitForSite(turns, clock(), 1)).toHaveLength(1);
  expect(looks).toBeLessThanOrEqual(7);
});

test('of what cf says when it fails, only what holds no setting is kept', () => {
  const output = [
    '├  Deploy',
    '▲  The local configuration differs from the remote configuration of your Worker:',
    '│     vars: {',
    '│  -    TIME_ZONE: "Somewhere/Private"',
    '│  +    TIME_ZONE: "Europe/London"',
    '│  +    CONTACT_URL: "https://a-long-private-addr..."',
    '│  env.PUBLIC_ORIGIN ("https://a-long-private-addre...")   Environment Variable',
    '■  Aborting the upload operation because of conflicts.',
    '',
    '{"error":{"kind":"api","message":"It did not complete.\\nTwice.","errors":[{"code":1}]}}',
  ].join('\n');

  expect(reasonsIn(output).split('\n')).toEqual([
    '▲  The local configuration differs from the remote configuration of your Worker:',
    '■  Aborting the upload operation because of conflicts.',
    'Different: TIME_ZONE, CONTACT_URL.',
    'It did not complete.',
    'Twice.',
  ]);
  for (const unclear of ['env.CONTACT_URL ("https://a-long-priv...")', '{"error":half']) {
    expect(reasonsIn(unclear)).toBe('cf did not say why it failed.');
  }
});

describe('the live version on the new schema', () => {
  const usesDatabase = /openD1Storage|openDatabase|openLocalDatabases/;

  test('every test that uses a database is run', () => {
    // These look at the database itself, or at the tools, and not at the app's own code.
    const others = /^scripts\/((migrations|deploy)\/|local-commands\.test\.ts$)/;
    const files = globSync('scripts/**/*.test.ts').filter((file) => !others.test(file));
    const missed = files.filter(
      (file) =>
        usesDatabase.test(readFileSync(file, 'utf8')) &&
        !databaseTests.some((path) => file === path || file.startsWith(`${path}/`)),
    );
    expect(missed).toEqual([]);
  });

  test('those that start a browser are left out, as the job that deploys has none', () => {
    const startsBrowser = globSync('scripts/**/*.test.ts').filter(
      (file) =>
        databaseTests.some((path) => file === path || file.startsWith(`${path}/`)) &&
        /from 'playwright'/.test(readFileSync(file, 'utf8')),
    );
    expect(browserTests).toEqual(expect.arrayContaining(startsBrowser));
    // One that also used the database would no longer be tried on the new schema.
    const lost = browserTests.filter(
      (file) => existsSync(file) && usesDatabase.test(readFileSync(file, 'utf8')),
    );
    expect(lost).toEqual([]);
  });

  test('its own code meets the new migrations, and the copy is removed', async () => {
    const live = git('.', 'rev-parse', 'HEAD').trim();
    const seen: string[][] = [];
    const fake: Run = async (_, args, { cwd }) => {
      seen.push([...args]);
      if (args[0] === 'exec') {
        expect([...readMigrations(join(cwd, 'migrations')).keys()].at(-1)).toBe('9999_new.sql');
        expect(git(cwd, 'rev-parse', 'HEAD').trim()).toBe(live);
        expect(browserTests.filter((path) => existsSync(join(cwd, path)))).toEqual([]);
      }
      return { ok: true, output: '' };
    };

    await checkLiveCode({
      repository: '.',
      live,
      migrations: new Map([['9999_new.sql', 'SELECT 1;']]),
      run: fake,
      environment: {},
      quote: (output) => output,
    });

    expect(seen[0]).toContain('--ignore-scripts');
    expect(seen[1]).toEqual(expect.arrayContaining(databaseTests));
    expect(git('.', 'worktree', 'list')).not.toContain('counterfoil-live-');
  });
});

test('a program gets only what it is given, and its words are kept', async () => {
  const env = plainEnvironment({ PATH: process.env['PATH'], SETUP_TOKEN: 'private' });
  expect(env).toEqual({ CI: 'true', PATH: process.env['PATH'] });

  const script = 'console.log(Object.keys(process.env).includes("HOME")); process.exit(3)';
  const result = await run('node', ['-e', script], { cwd: tmpdir(), env, minutes: 1 });
  expect(result).toEqual({ ok: false, output: 'false\n' });
  expect((await run('no-such-program', [], { cwd: tmpdir(), env, minutes: 1 })).ok).toBe(false);
});

test('a program that takes too long is stopped, with those that it started', async () => {
  const env = plainEnvironment(process.env);
  const child = "require('node:child_process').spawn('sleep', ['60'], { stdio: 'inherit' })";
  const result = await run('node', ['-e', child], { cwd: tmpdir(), env, minutes: 0.01 });
  expect(result.ok).toBe(false);
  expect(result.output).toContain('took too long');
});
