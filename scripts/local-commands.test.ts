import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { D1Database } from '@cloudflare/workers-types';
import { Miniflare } from 'miniflare';
import { expect, onTestFinished, test } from 'vitest';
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
});
