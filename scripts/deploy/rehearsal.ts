import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  cleanBuildOutputDir,
  getWorkerAssetsDir,
  getWorkerBundleDir,
  getWorkerConfigPath,
  writeRootConfig,
} from '@cloudflare/build-output-utils';
import { pagePolicy } from '#api/security-headers.ts';
import configuration from '../../cloudflare.config.ts';
import type { LocalDatabase } from '../local-d1.ts';
import { git, readMigrations } from '../migrations/history.ts';
import { applySql } from '../migrations/library.ts';
import { type Run, run as runProgram } from './commands.ts';
import { deploy } from './deploy.ts';
import type { World } from './job.ts';
import { messageFor } from './live-version.ts';
import type { WorkerConfig } from './output.ts';
import { createRepository } from './repository.ts';
import { backupSettingNames, type Settings, settingsFingerprint } from './settings.ts';
import { type Binding, createStandIn, Refusal, type Upload } from './stand-in.ts';
import { backUpWeekly } from './weekly.ts';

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

const page = (commit: string) =>
  `<div id="root"></div><script type="module" src="/assets/${commit}.js"></script>`;

/** What a build leaves behind, from the real configuration, for a Worker that does nothing. */
async function writeBuild(
  folder: string,
  analytics: string | undefined,
  policy: string | undefined,
) {
  const { entrypoint: _, ...worker } = configuration.worker;
  await cleanBuildOutputDir(folder);
  await writeRootConfig({ root: folder, buildContext: { isPreview: false, mode: 'production' } });
  mkdirSync(getWorkerBundleDir(folder), { recursive: true });
  mkdirSync(getWorkerAssetsDir(folder), { recursive: true });
  writeFileSync(join(getWorkerBundleDir(folder), 'index.js'), 'export default {};');
  const commit = git(folder, 'rev-parse', 'HEAD').trim();
  writeFileSync(join(getWorkerAssetsDir(folder), 'index.html'), page(commit));
  if (policy) {
    const headers = readFileSync('public/_headers', 'utf8').replace(pagePolicy(false), policy);
    writeFileSync(join(getWorkerAssetsDir(folder), '_headers'), headers);
  }
  const env = {
    ...worker.env,
    ...(analytics && { WEB_ANALYTICS: { type: 'text', value: analytics } }),
  };
  const manifest = { type: 'partial', mainModule: 'index.js', modules: {} };
  writeFileSync(getWorkerConfigPath(folder), JSON.stringify({ ...worker, env, manifest }));
}

/** A fault of the storage: a title in the backup is no longer what was written. */
export function changeOneRow(key: string, value: string): string {
  if (!key.includes('/part-')) return value;
  const text = gunzipSync(Buffer.from(value, 'base64')).toString();
  return gzipSync(text.replace('Orchard Street', 'Orchard Lane')).toString('base64');
}

/** The scheduled work that the configuration asks for. */
export const schedules = configuration.worker.triggers.map(({ schedule }) => ({ cron: schedule }));

/** What `cf` makes of a binding, as far as the stand-in looks at it. */
function asUploaded([name, { type, id, value }]: [string, WorkerConfig['env'][string]]): Binding[] {
  if (type === 'text') return [{ name, type: 'plain_text', text: String(value) }];
  if (type === 'd1') return [{ name, type, database_id: id }];
  if (type === 'kv') return [{ name, type: 'kv_namespace', namespace_id: id }];
  return type === 'secret' ? [] : [{ name, type }];
}

/**
 * Everything that a deployment touches, with nothing real in it: Cloudflare, GitHub and the
 * site itself, around a real local D1 and a real Git repository. A test changes `faults` to
 * say what goes wrong. `cf` is only imitated, because the real one takes a second
 * each time, until `useRealCf` is called.
 */
export function openRehearsal({ d1, migrate }: LocalDatabase) {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-rehearsal-'));
  const resources = [secrets.D1_DATABASE_ID, secrets.OAUTH_KV_ID, secrets.BACKUPS_KV_ID];
  const cloudflare = createStandIn({
    d1,
    token: secrets.CLOUDFLARE_API_TOKEN,
    worker: configuration.worker.name,
    origin: secrets.PUBLIC_ORIGIN,
    resources,
    now: () => time,
  });
  const { kv, versions, deployed, events, site, query } = cloudflare;
  const issues: { title: string; state: 'open' | 'closed' }[] = [];
  const printed: string[] = [];
  const environmentsSeen: { command: string; env: Record<string, string> }[] = [];
  /** The folders that `cf` ran in. */
  const privateFolders: string[] = [];
  let listening: { address: string; close: () => void } | undefined;
  const faults = Object.assign(cloudflare.faults, {
    liveTests: true,
    cfSays: '',
    siteHangs: false,
    withoutCertificate: new Set<string>(),
    /** The run is stopped for good as soon as the new version is live. */
    killedAfterUpload: false,
    minutesOfBuild: 0,
    minutesOfLiveTests: 0,
    takesOverAfterRollback: false,
    duringMigration: () => {},
    /** The build pays no attention to the setting that it is given. */
    buildIgnoresAnalytics: false,
    buildLosesHeaders: false,
    /** The pages get the policy that belongs to the other setting. */
    buildMistakesPolicy: false,
  });
  let time = Date.UTC(2026, 11, 24, 10);
  /** What Cloudflare finishes only later, by itself. */
  let later = () => {};
  const pass = (milliseconds: number) => {
    time += milliseconds;
  };

  const fetch = async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === 'api.cloudflare.com') {
      return cloudflare.answerCloudflare(new Request(url, init));
    }
    if (url.hostname === 'api.github.com') return Response.json(issues);
    if (site.hostnames.includes(url.hostname) && !faults.withoutCertificate.has(url.hostname)) {
      if (faults.siteHangs) {
        // Each look asks for everything at once, so only the first of them takes time.
        if (url.pathname === '/healthz') pass(15_000);
        throw new Error('Too slow');
      }
      return cloudflare.answerSite(url.pathname);
    }
    throw new Error(`Nothing answers at ${url}`);
  };

  async function build(cwd: string, analytics: string | undefined) {
    pass(faults.minutesOfBuild * 60_000);
    const seen = faults.buildIgnoresAnalytics ? 'on' : analytics;
    const policy = pagePolicy((seen === 'on') !== faults.buildMistakesPolicy);
    await writeBuild(cwd, seen, faults.buildLosesHeaders ? undefined : policy);
  }

  function imitateDeploy(args: readonly string[], cwd: string): void {
    const config = JSON.parse(readFileSync(getWorkerConfigPath(cwd), 'utf8')) as WorkerConfig;
    const assets = getWorkerAssetsDir(cwd);
    const given: Record<string, string> = args.includes('--secrets-file')
      ? JSON.parse(readFileSync(join(cwd, 'secrets.json'), 'utf8'))
      : {};
    const headers = join(assets, '_headers');
    const sent: Upload = {
      bindings: [
        ...Object.entries(config.env).flatMap(asUploaded),
        given['SETUP_TOKEN']
          ? { name: 'SETUP_TOKEN', type: 'secret_text', text: given['SETUP_TOKEN'] }
          : { name: 'SETUP_TOKEN', type: 'inherit' },
      ],
      annotations: { 'workers/message': args[args.indexOf('--message') + 1] ?? '' },
      ...(existsSync(headers) && {
        assets: { config: { _headers: readFileSync(headers, 'utf8') } },
      }),
    };
    const html = readFileSync(join(assets, 'index.html'), 'utf8');
    const goLive = () => cloudflare.release(cloudflare.upload(sent, html).id, false);
    if (faults.deployStopsAt === 'too late') {
      later = goLive;
      throw new Error('It took too long.');
    }
    goLive();
    if (faults.deployStopsAt === 'hostname') throw new Refusal(403, 10000, 'Authentication error');
    cloudflare.setHostnames(config.domains ?? []);
    cloudflare.setSchedules(schedules);
  }

  async function imitateCf(args: readonly string[], cwd: string): Promise<void> {
    if (args[0] === 'd1') {
      faults.duringMigration();
      return migrate(readMigrations(join(cwd, 'migrations')));
    }
    if (args[0] === 'deploy') return imitateDeploy(args, cwd);
    const { versions: asked } = JSON.parse(args[args.indexOf('--body') + 1] ?? '');
    const [left] = deployed;
    cloudflare.release(asked[0].version_id, args.includes('--bypass-deployment-checks'));
    if (faults.takesOverAfterRollback && left) later = () => deployed.unshift(left);
  }

  const runCf: Run = async (command, args, { cwd, env, minutes }) => {
    privateFolders.push(cwd);
    if (args[0] === 'd1') events.push('migrate');
    if (args[0] === 'workers' && !args.includes('--bypass-deployment-checks')) {
      events.push('roll back');
    }
    if (listening) {
      // Without this it could reach a real account.
      if (env['CLOUDFLARE_API_TOKEN'] !== secrets.CLOUDFLARE_API_TOKEN) throw new Error(command);
      return runProgram(resolve('node_modules/.bin/cf'), args, {
        cwd,
        minutes,
        env: {
          ...env,
          PATH: process.env['PATH'] ?? '',
          CI: 'true',
          CLOUDFLARE_API_BASE_URL: listening.address,
        },
      });
    }
    try {
      await imitateCf(args, cwd);
    } catch (error) {
      const errors = error instanceof Refusal ? [{ code: error.code }] : [];
      const message = faults.cfSays || (error instanceof Error ? error.message : '');
      return { ok: false, output: `\n${JSON.stringify({ error: { message, errors } })}\n` };
    }
    if (args[0] === 'deploy' && faults.killedAfterUpload) {
      throw new Error('GitHub has ended the job');
    }
    return { ok: true, output: '' };
  };

  const run: Run = async (command, args, options) => {
    const { cwd, env } = options;
    environmentsSeen.push({ command: `${command} ${args.join(' ')}`, env });
    if (command !== 'pnpm') return runCf(command, args, options);
    if (args[0] === 'build') await build(cwd, env['WEB_ANALYTICS']);
    if (args.includes('vitest')) {
      events.push(`live tests with ${[...readMigrations(join(cwd, 'migrations')).keys()].at(-1)}`);
      pass(faults.minutesOfLiveTests * 60_000);
      return { ok: faults.liveTests, output: 'no such column: stubs.colour' };
    }
    return { ok: true, output: '' };
  };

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

  /** What a run is given when it starts, a minute after whatever came before. */
  function worldNow(changes: Record<string, string | undefined> = {}): World {
    pass(60_000);
    return {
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
    };
  }

  git(folder, 'init', '--quiet', '--initial-branch=main');
  cpSync('migrations', join(folder, 'migrations'), { recursive: true });
  commit({
    '.gitignore': '.cloudflare/',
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
    privateFolders,
    requests: cloudflare.requests,
    changeInDashboard: cloudflare.changeInDashboard,
    /** From now on the real `cf` runs, and finds the stand-in in place of Cloudflare. */
    async useRealCf(): Promise<void> {
      listening = await cloudflare.listen();
    },
    /** One more in the account, with the same rows. */
    addDatabase: (id: string) => resources.push(id),
    site,
    faults,
    fetch: fetch as typeof globalThis.fetch,
    run,
    commit,
    /** As if somebody else had made it, or had changed the setup token in the dashboard. */
    addForeignVersion() {
      const last = cloudflare.serving();
      if (last) cloudflare.changeInDashboard({ token: `changed after ${last.number}` });
      else deployed.unshift(cloudflare.addVersion({ bindings: [] }).number);
    },
    /** As somebody does by hand in the dashboard. */
    deployAgain: (number: number) => deployed.unshift(number),
    checkOut: (one: string) => git(folder, 'checkout', '--quiet', one),
    liveCommit: () => cloudflare.serving()?.commit,
    liveVersion: () => deployed[0],
    /** As a first deployment leaves it, with a library that has filled up since. */
    async start(): Promise<string> {
      await migrate(readMigrations(join(folder, 'migrations')));
      await applySql(d1, readFileSync('scripts/migrations/seed.sql', 'utf8'));
      const commit = git(folder, 'rev-parse', 'HEAD').trim();
      const settings = settingsFingerprint(environment as Settings);
      const annotations = { 'workers/message': messageFor({ commit, settings }) };
      const token = { name: 'SETUP_TOKEN', type: 'secret_text', text: secrets.SETUP_TOKEN };
      const headers = { config: { _headers: readFileSync('public/_headers', 'utf8') } };
      const database = { name: 'DB', type: 'd1', database_id: secrets.D1_DATABASE_ID };
      const upload = { bindings: [token, database], annotations, assets: headers };
      const { id: versionId, number } = cloudflare.addVersion(upload, page(commit));
      deployed.unshift(number);
      kv.set('passed', JSON.stringify({ commit, settings, versionId, number }));
      site.worker = configuration.worker.name;
      site.schedules = schedules;
      return commit;
    },
    now: () => time,
    pass,
    deploy: (changes: Record<string, string | undefined> = {}) => deploy(worldNow(changes)),
    /** Given no more than the workflow gives it. */
    backUpWeekly: (changes: Record<string, string | undefined> = {}) => {
      const given = Object.fromEntries(backupSettingNames.map((name) => [name, secrets[name]]));
      return backUpWeekly({ ...worldNow(), environment: { ...given, ...changes } });
    },
    close() {
      listening?.close();
      rmSync(folder, { recursive: true });
    },
  };
}

export type Rehearsal = ReturnType<typeof openRehearsal>;
