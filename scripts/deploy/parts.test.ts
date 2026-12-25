import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createTestHarness, type TestHarness } from 'wrangler';
import { git, readMigrations } from '../migrations/history.ts';
import { scriptsIn, siteProblems, waitForSite } from './check-site.ts';
import { createCloudflare } from './cloudflare.ts';
import { plainEnvironment, type Run, run } from './commands.ts';
import { checkLiveCode, databaseTests } from './live-tests.ts';
import { readLiveVersion } from './live-version.ts';
import { canAffectApp } from './plan.ts';
import { createRedactor } from './redact.ts';
import { environment, secrets } from './rehearsal.ts';
import { productionConfig, readSettings, type Settings, settingsFingerprint } from './settings.ts';

const settings = environment as Settings;

test('the settings take the place of the placeholders, and secrets stay out', () => {
  const config = productionConfig('.', settings, '/migrations');

  expect(config).toMatchObject({
    name: 'counterfoil',
    main: resolve('src/worker.ts'),
    workers_dev: false,
    preview_urls: false,
    routes: [{ pattern: 'stubs.example', custom_domain: true }],
    d1_databases: [{ binding: 'DB', database_id: secrets.D1_DATABASE_ID }],
    vars: { TIME_ZONE: 'Europe/London', PUBLIC_ORIGIN: 'https://stubs.example' },
  });
  const text = JSON.stringify(config);
  expect(text).not.toMatch(/0{32}|0{8}-0{4}/);
  for (const name of ['SETUP_TOKEN', 'CLOUDFLARE_API_TOKEN', 'BACKUPS_KV_ID'] as const) {
    expect(text).not.toContain(secrets[name]);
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

  const { vars } = productionConfig('.', settings, '/migrations');
  expect(vars).toMatchObject({ EXTRA_REDIRECT_URIS: secrets.EXTRA_REDIRECT_URIS });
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
  ['wrangler.jsonc', true],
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

describe('the checks after going live', () => {
  const origin = 'https://stubs.example';
  const folder = resolve('dist', 'site-checks');
  let server: TestHarness;
  const fetch = (url: string, init?: RequestInit) =>
    server.fetch(url.slice(origin.length), init as object) as unknown as Promise<Response>;

  // The real Worker with the configuration that production gets.
  beforeAll(async () => {
    mkdirSync(join(folder, 'client'), { recursive: true });
    writeFileSync(join(folder, 'client/_headers'), readFileSync('public/_headers'));
    writeFileSync(
      join(folder, 'client/index.html'),
      '<div id="root"></div><script type="module" crossorigin src="/assets/index-1.js"></script>',
    );
    const { routes: _, ...config } = productionConfig('.', settings, resolve('migrations'));
    const configPath = join(folder, 'wrangler.json');
    const assets = { ...config.assets, directory: join(folder, 'client') };
    writeFileSync(configPath, JSON.stringify({ ...config, assets }));
    const vars = { ...config.vars, SETUP_TOKEN: secrets.SETUP_TOKEN };
    server = createTestHarness({ workers: [{ configPath, vars }] });
    await server.listen();
    await server.getWorker().applyD1Migrations('DB');
  }, 30_000);
  afterAll(async () => {
    await server.close();
    rmSync(folder, { recursive: true });
  });

  test('pass on the real Worker, and only for the version that was built', async () => {
    const html = readFileSync(join(folder, 'client/index.html'), 'utf8');
    expect(scriptsIn(html)).toEqual(['/assets/index-1.js']);

    expect(await siteProblems(fetch, origin, scriptsIn(html))).toEqual([]);
    expect(await siteProblems(fetch, origin, ['/assets/index-2.js'])).toEqual([
      '/ is still another version',
    ]);
  });

  test('find a site that answers with something else, or not at all', async () => {
    const wrong = await siteProblems(async () => new Response('Welcome'), origin, []);
    expect(wrong).toContain('/mcp answers 200 and not 401');
    expect(wrong).toContain('/ is not the app');
    expect(wrong.join()).not.toContain(origin);

    const silent = await siteProblems(() => Promise.reject(new Error(origin)), origin, []);
    expect(silent).toHaveLength(6);
    expect(silent[0]).toBe('/healthz does not answer');
  });

  test('see a database that does not work, and tell a stranger nothing about it', async () => {
    const { DB } = await server.getWorker<{ DB: D1Database }>().getEnv();
    await DB.prepare('ALTER TABLE sessions RENAME TO elsewhere').run();
    expect(await siteProblems(fetch, origin, [])).toEqual([
      '/api/passkeys answers 500 and not 401',
    ]);
    await DB.prepare('ALTER TABLE elsewhere RENAME TO sessions').run();
    expect(await siteProblems(fetch, origin, [])).toEqual([]);
  });

  test('need two passes in a row, and end in time', async () => {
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
});

describe('the live version on the new schema', () => {
  test('every test that uses a database is run', () => {
    const others = /^scripts\/(migrations|deploy)\//;
    const files = globSync('scripts/**/*.test.ts').filter((file) => !others.test(file));
    const usesDatabase = /openD1Storage|openDatabase|openLocalDatabases/;
    const missed = files.filter(
      (file) =>
        usesDatabase.test(readFileSync(file, 'utf8')) &&
        !databaseTests.some((path) => file === path || file.startsWith(`${path}/`)),
    );
    expect(missed).toEqual([]);
  });

  test('its own code meets the new migrations, and the copy is removed', async () => {
    const live = git('.', 'rev-parse', 'HEAD').trim();
    const seen: string[][] = [];
    const fake: Run = async (_, args, { cwd }) => {
      seen.push([...args]);
      if (args[0] === 'exec') {
        expect([...readMigrations(join(cwd, 'migrations')).keys()].at(-1)).toBe('9999_new.sql');
        expect(git(cwd, 'rev-parse', 'HEAD').trim()).toBe(live);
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
