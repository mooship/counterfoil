import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { securityHeaders } from '#api/security-headers.ts';
import type { LocalDatabase } from '../local-d1.ts';
import { git, readMigrations } from '../migrations/history.ts';
import { applySql } from '../migrations/library.ts';
import { queryLocally } from './backup.ts';
import type { Run } from './commands.ts';
import { deploy } from './deploy.ts';
import { messageFor } from './live-version.ts';
import { createRepository } from './repository.ts';
import { type Settings, settingsFingerprint } from './settings.ts';

/** Invented, with the form of real ones. */
export const secrets = {
  CLOUDFLARE_API_TOKEN: 'invented-api-token-that-opens-nothing',
  CLOUDFLARE_ACCOUNT_ID: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
  D1_DATABASE_ID: '0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9',
  OAUTH_KV_ID: '11112222333344445555666677778888',
  BACKUPS_KV_ID: '99990000aaaabbbbccccddddeeeeffff',
  SETUP_TOKEN: 'an+invented+setup+token+for+the+tests+00001=',
  TIME_ZONE: 'Europe/London',
  PUBLIC_ORIGIN: 'https://stubs.example',
  INSTANCE_NAME: 'Invented Name',
  CONTACT_URL: 'mailto:owner@stubs.example',
  EXTRA_REDIRECT_URIS: 'https://connected.example/callback https://second.example/back',
};
export const environment = {
  ...secrets,
  WEB_ANALYTICS: 'off',
  GITHUB_REPOSITORY: 'example/counterfoil',
  GITHUB_TOKEN: 'invented-github-token',
};

const bookmark = '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';

type Version = { id: string; number: number; message: string | undefined; secrets: string[] };
const uuidFor = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

/**
 * Everything that a deployment touches, with nothing real in it: Cloudflare's API, KV,
 * Wrangler, GitHub and the site itself, around a real local D1 and a real Git repository.
 * A test changes `faults` to say what goes wrong.
 */
export function openRehearsal({ d1, migrate }: LocalDatabase) {
  const query = queryLocally(d1);
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-rehearsal-'));

  const kv = new Map<string, string>();
  const versions: Version[] = [];
  /** Version numbers, the latest first. */
  const deployed: number[] = [];
  const issues: { title: string; state: 'open' | 'closed' }[] = [];
  /** What changed something, in order. */
  const events: string[] = [];
  const printed: string[] = [];
  const environmentsSeen: { command: string; env: Record<string, string> }[] = [];
  const site = { worker: undefined as string | undefined, resolves: false };
  const faults = {
    storePart: (_key: string) => false,
    changeStored: (_key: string, value: string) => value,
    deployStopsAt: undefined as 'upload' | 'too late' | 'hostname' | undefined,
    rollback: false,
    liveTests: true,
    brokenCommits: new Set<string>(),
    wranglerSays: '',
    duringRead: async (_sql: string) => {},
    /** What Cloudflare's API is too busy for. */
    busy: (_path: string) => false,
    siteHangs: false,
    /** The run is stopped for good as soon as the new version is live. */
    killedAfterUpload: false,
    minutesOfBuild: 0,
    minutesOfLiveTests: 0,
    takesOverAfterRollback: false,
    duringMigration: () => {},
  };
  let time = Date.UTC(2026, 11, 24, 10);
  /** What Cloudflare finishes only later, by itself. */
  let later = () => {};
  const pass = (milliseconds: number) => {
    time += milliseconds;
  };

  const commitOf = (number: number | undefined) =>
    /^commit (\w+)/.exec(versions.find((version) => version.number === number)?.message ?? '')?.[1];
  const versionById = (id: string) => versions.find((version) => version.id === id);

  const json = (result: unknown, status = 200, errors: unknown[] = []) =>
    Response.json({ success: status < 400, result, errors, messages: [] }, { status });

  async function answerCloudflare(url: URL, init: RequestInit): Promise<Response> {
    const path = url.pathname.replace(/^\/client\/v4\/accounts\/[^/]+/, '');
    const authorised = new Headers(init.headers).get('Authorization');
    if (authorised !== `Bearer ${secrets.CLOUDFLARE_API_TOKEN}`) {
      return json(null, 403, [{ code: 10000, message: 'Authentication error' }]);
    }
    if (faults.busy(path)) return json(null, 503);
    if (path.endsWith('/query')) {
      const { sql, params } = JSON.parse(String(init.body)) as { sql: string; params: unknown[] };
      await faults.duringRead(sql);
      return json([{ results: await query(sql, params), success: true }]);
    }
    if (path.endsWith('/time_travel/bookmark')) return json({ bookmark });
    if (path.endsWith('/keys')) {
      const names = [...kv.keys()].filter((key) =>
        key.startsWith(url.searchParams.get('prefix') ?? ''),
      );
      return json(names.sort().map((name) => ({ name })));
    }
    if (path.includes('/values/')) {
      const key = decodeURIComponent(path.split('/values/')[1] ?? '');
      if (init.method === 'PUT') {
        if (faults.storePart(key))
          return json(null, 400, [{ code: 10033, message: 'No more writes' }]);
        kv.set(key, faults.changeStored(key, String(init.body)));
        if (key.endsWith('/manifest')) events.push('backup');
        if (key.includes('/part-')) events.push('part');
        return json({});
      }
      if (init.method === 'DELETE') return json(kv.delete(key));
      const value = kv.get(key);
      return value === undefined ? json(null, 404) : new Response(value);
    }
    if (path.startsWith('/workers/domains')) {
      const hostname = url.searchParams.get('hostname');
      return json(site.worker ? [{ hostname, service: site.worker }] : []);
    }
    if (path.endsWith('/deployments')) {
      if (deployed.length === 0) {
        return json(null, 404, [{ code: 10007, message: 'This Worker does not exist' }]);
      }
      return json({
        deployments: deployed.map((number) => ({
          versions: [{ version_id: uuidFor(number), percentage: 100 }],
        })),
      });
    }
    const version = versionById(path.split('/versions/')[1] ?? '');
    if (!version) return json(null, 404, [{ code: 7003, message: 'No route' }]);
    const { id, number, message } = version;
    return json({ id, number, ...(message && { annotations: { 'workers/message': message } }) });
  }

  function answerSite(path: string): Response {
    const commit = commitOf(deployed[0]) ?? '';
    const headers = { ...securityHeaders } as Record<string, string>;
    const origin = secrets.PUBLIC_ORIGIN;
    if (path === '/healthz') {
      const broken = faults.brokenCommits.has(commit);
      return Response.json({ status: 'ok' }, { status: broken ? 503 : 200, headers });
    }
    if (path === '/api/passkeys') {
      return Response.json({ error: { code: 'not_signed_in' } }, { status: 401, headers });
    }
    if (path === '/mcp') {
      headers['WWW-Authenticate'] =
        `Bearer realm="OAuth", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`;
      return new Response('{}', { status: 401, headers });
    }
    if (path.startsWith('/.well-known')) {
      return Response.json({ issuer: origin, resource: `${origin}/mcp` }, { headers });
    }
    const page = `<div id="root"></div><script type="module" src="/assets/${commit}.js"></script>`;
    return new Response(page, { headers });
  }

  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.cloudflare.com') return answerCloudflare(url, init);
    if (url.hostname === 'api.github.com') return Response.json(issues);
    if (url.origin === secrets.PUBLIC_ORIGIN) {
      if (faults.siteHangs) {
        // Each look asks for everything at once, so only the first of them takes time.
        if (url.pathname === '/healthz') pass(15_000);
        throw new Error('Too slow');
      }
      return answerSite(url.pathname);
    }
    throw new Error(`Nothing answers at ${url}`);
  };

  const run: Run = async (command, args, { cwd, env }) => {
    const words = args.filter((arg) => !arg.startsWith('/')).join(' ');
    environmentsSeen.push({ command: `${command} ${words}`, env });
    if (command === 'pnpm') {
      if (args[0] === 'build') {
        pass(faults.minutesOfBuild * 60_000);
        mkdirSync(join(cwd, 'dist/client'), { recursive: true });
        const head = git(cwd, 'rev-parse', 'HEAD').trim();
        const html = `<div id="root"></div><script type="module" src="/assets/${head}.js"></script>`;
        writeFileSync(join(cwd, 'dist/client/index.html'), html);
      }
      if (args.includes('vitest')) {
        events.push(
          `live tests with ${[...readMigrations(join(cwd, 'migrations')).keys()].at(-1)}`,
        );
        pass(faults.minutesOfLiveTests * 60_000);
        return { ok: faults.liveTests, output: 'no such column: stubs.colour' };
      }
      return { ok: true, output: '' };
    }

    const config = JSON.parse(readFileSync(args[args.indexOf('--config') + 1] ?? '', 'utf8'));
    if (args[0] === 'd1') {
      events.push('migrate');
      try {
        faults.duringMigration();
        await migrate(readMigrations(config.d1_databases[0].migrations_dir));
        return { ok: true, output: '' };
      } catch (error) {
        return { ok: false, output: `${faults.wranglerSays}${error}` };
      }
    }
    if (args[0] === 'rollback') {
      events.push('roll back');
      const version = versionById(args[1] ?? '');
      if (faults.rollback || !version) return { ok: false, output: 'Not possible' };
      const [left] = deployed;
      deployed.unshift(version.number);
      if (faults.takesOverAfterRollback && left) later = () => deployed.unshift(left);
      return { ok: true, output: '' };
    }
    if (faults.deployStopsAt === 'upload') return { ok: false, output: faults.wranglerSays };
    const position = args.indexOf('--secrets-file');
    const given = position < 0 ? {} : JSON.parse(readFileSync(args[position + 1] ?? '', 'utf8'));
    const upload = () => {
      events.push('go live');
      addVersion(args[args.indexOf('--message') + 1], Object.keys(given));
    };
    if (faults.deployStopsAt === 'too late') {
      later = upload;
      return { ok: false, output: 'It took too long.' };
    }
    upload();
    if (faults.deployStopsAt === 'hostname') return { ok: false, output: faults.wranglerSays };
    site.worker = config.name;
    if (faults.killedAfterUpload) throw new Error('GitHub has ended the job');
    return { ok: true, output: '' };
  };

  function addVersion(message: string | undefined, names: string[] = []) {
    const number = versions.length + 1;
    versions.push({ id: uuidFor(number), number, message, secrets: names });
    deployed.unshift(number);
  }

  /** Commits these files as well as what was there. Returns the commit. */
  function commit(files: Record<string, string>): string {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    }
    git(folder, 'add', '--all');
    const author = ['-c', 'user.name=Example', '-c', 'user.email=example@example.com'];
    git(
      folder,
      ...author,
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--quiet',
      '--no-verify',
      '-m',
      'A change',
    );
    return git(folder, 'rev-parse', 'HEAD').trim();
  }

  git(folder, 'init', '--quiet', '--initial-branch=main');
  cpSync('migrations', join(folder, 'migrations'), { recursive: true });
  cpSync('wrangler.jsonc', join(folder, 'wrangler.jsonc'));
  commit({
    '.gitignore': 'dist/',
    'src/worker.ts': 'export default {};',
    'scripts/storage/example.test.ts': '',
  });

  return {
    d1,
    query,
    folder,
    kv,
    versions,
    issues,
    events,
    printed,
    environmentsSeen,
    site,
    faults,
    fetch: fetch as typeof globalThis.fetch,
    run,
    commit,
    addVersion,
    /** As somebody does by hand in the dashboard. */
    deployAgain: (number: number) => deployed.unshift(number),
    checkOut: (one: string) => git(folder, 'checkout', '--quiet', one),
    liveCommit: () => commitOf(deployed[0]),
    liveVersion: () => deployed[0],
    /** As a first deployment leaves it, with a library that has filled up since. */
    async start(): Promise<string> {
      await migrate(readMigrations(join(folder, 'migrations')));
      await applySql(d1, readFileSync('scripts/migrations/seed.sql', 'utf8'));
      const commit = git(folder, 'rev-parse', 'HEAD').trim();
      const settings = settingsFingerprint(environment as Settings);
      addVersion(messageFor({ commit, settings }));
      const versionId = uuidFor(versions.length);
      kv.set('passed', JSON.stringify({ commit, settings, versionId, number: versions.length }));
      site.worker = 'counterfoil';
      return commit;
    },
    now: () => time,
    deploy: (changes: Record<string, string | undefined> = {}) => {
      pass(60_000);
      return deploy({
        environment: { ...environment, ...changes },
        plainEnvironment: { PATH: '/bin' },
        repository: createRepository(folder),
        fetch: fetch as typeof globalThis.fetch,
        run,
        wait: async (milliseconds) => {
          pass(milliseconds);
          const happens = later;
          later = () => {};
          happens();
        },
        now: () => new Date(time),
        resolves: async () => site.resolves,
        print: (line) => printed.push(line),
      });
    },
    close: () => rmSync(folder, { recursive: true }),
  };
}

export type Rehearsal = ReturnType<typeof openRehearsal>;
