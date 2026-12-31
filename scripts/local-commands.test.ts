import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { Miniflare } from 'miniflare';
import type { Plugin } from 'vite';
import { expect, onTestFinished, test, vi } from 'vitest';
import { securityHeaders } from '#api/security-headers.ts';
import { sourceUrlSchema } from '#domain/source.ts';
import { configurationNames } from '#infrastructure/configuration.ts';
import configuration from '../cloudflare.config.ts';
import { openLocalDatabases } from './local-d1.ts';
import { readMigrations } from './migrations/history.ts';

const { cf, ...scripts }: Record<string, string> = JSON.parse(
  readFileSync('package.json', 'utf8'),
).scripts;
const databaseId = configuration.worker.env.DB.id ?? '';

test('no script can reach a Cloudflare account, even with a flag left out', () => {
  // These win over a login on this computer, over any .env file and over Cloudflare's address.
  const noAccount = 'CLOUDFLARE_API_TOKEN=none CLOUDFLARE_API_BASE_URL=http://127.0.0.1:9';
  expect(cf?.endsWith(` ${noAccount} cf`)).toBe(true);

  expect(scripts['dev']).toContain('pnpm cf dev');
  for (const [name, command] of Object.entries(scripts)) {
    const rest = command.replaceAll('pnpm cf ', '').replaceAll(`${noAccount} vite `, '');
    expect(rest, `${name} runs one of them by itself`).not.toMatch(
      /\b(cf|cloudflare|wrangler|vite)\b/,
    );
  }
});

test('cf asks nothing and reports nothing', () => {
  expect(cf?.split(' ')).toEqual(expect.arrayContaining(['CI=true', 'DO_NOT_TRACK=1']));
});

test('.dev.vars may set every setting that the Worker reads, and nothing else', () => {
  const declared = Object.entries(configuration.worker.env)
    .filter(([, { type }]) => type === 'secret')
    .map(([name]) => name);

  expect(new Set(declared)).toEqual(new Set(configurationNames));
});

// `pnpm dev` cannot start the Worker once the configuration has loaded a module of it.
test('the configuration loads no module of the Worker', () => {
  expect(readFileSync('cloudflare.config.ts', 'utf8')).not.toMatch(/from '(?:\.|#)/);
});

// It is not a setting of an instance, so a deployment does not check it before going live.
test('the address of the source that the configuration declares is one that can be read', () => {
  const { SOURCE_URL } = configuration.worker.env;

  expect(SOURCE_URL.type).toBe('text');
  expect(sourceUrlSchema.safeParse(SOURCE_URL.value).success).toBe(true);
});

test('in development, no account is used, and /authorize lets in what Vite adds', async () => {
  const cloudflare = vi.fn(() => []);
  vi.doMock('@cloudflare/vite-plugin', () => ({ cloudflare }));
  // Under Vitest, the configuration leaves the Worker out.
  vi.stubEnv('VITEST', '');
  onTestFinished(() => {
    vi.doUnmock('@cloudflare/vite-plugin');
    vi.unstubAllEnvs();
  });

  const { default: vite } = await import('../vite.config.ts');

  expect(cloudflare).toHaveBeenCalledWith(expect.objectContaining({ remoteBindings: false }));

  const plugin = ([vite.plugins].flat(3) as Plugin[]).find(
    (each) => each?.name === 'nonce-for-vite',
  );
  const use = vi.fn();
  (plugin?.configureServer as ((server: unknown) => void) | undefined)?.({ middlewares: { use } });
  const [path, handle] = use.mock.calls[0] ?? [];
  const sent = vi.fn();
  const response = { writeHead: sent };
  handle?.({}, response, () => {});
  const policy = 'content-security-policy';
  response.writeHead(200, { [policy]: securityHeaders['Content-Security-Policy'] });

  expect(path).toBe('/authorize');
  expect(sent.mock.calls[0]?.[1][policy]).toMatch(/script-src 'self' 'nonce-development'/);
  expect(sent.mock.calls[0]?.[1][policy]).toMatch(/style-src 'self' 'nonce-development'/);
});

test('the database that is made ready is the one that the Worker opens', () => {
  expect(databaseId).not.toBe('');
  for (const name of ['dev', 'preview']) {
    expect(scripts[name]).toContain(`d1 migrations apply ${databaseId} --local`);
  }
});

test('cf applies the migrations just as the tests do', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-cf-'));
  execFileSync(
    'pnpm',
    ['cf', 'd1', 'migrations', 'apply', databaseId, '--local', '--persist-to', folder],
    // Without the login of whoever runs this.
    { env: { ...process.env, HOME: folder, XDG_CONFIG_HOME: folder }, stdio: 'pipe' },
  );
  const byCf = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    resourcePersistencePath: join(folder, 'v3'),
    workers: [
      {
        config: {
          name: 'counterfoil',
          compatibilityDate: configuration.worker.compatibilityDate,
          env: { DB: { type: 'd1', id: databaseId } },
          manifest: {
            mainModule: 'worker.js',
            modules: { 'worker.js': { type: 'esm', contents: 'export default {};' } },
          },
        },
      },
    ],
  });
  const { databases, close } = await openLocalDatabases(['DB']);
  onTestFinished(async () => {
    await Promise.all([byCf.dispose(), close()]);
    rmSync(folder, { recursive: true });
  });
  await databases.DB.migrate(readMigrations('migrations'));

  const read = async (d1: D1Database) => [
    (
      await d1
        .prepare("SELECT name, sql FROM sqlite_master WHERE name <> 'd1_migrations' ORDER BY name")
        .all()
    ).results,
    (await d1.prepare('SELECT id, name FROM d1_migrations').all()).results,
  ];
  const made = await read((await byCf.getD1Database('DB')) as unknown as D1Database);

  expect(made[1]).toHaveLength(readMigrations('migrations').size);
  expect(made).toEqual(await read(databases.DB.d1));
}, 30_000);
