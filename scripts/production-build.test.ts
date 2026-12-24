import { execFileSync } from 'node:child_process';
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createTestHarness, experimental_readRawConfig, type TestHarness } from 'wrangler';
import { securityHeaders } from '#api/security-headers.ts';

const vars = {
  INSTANCE_NAME: 'Stubs',
  PUBLIC_ORIGIN: 'https://stubs.example',
  CONTACT_URL: 'https://stubs.example/contact',
  WEB_ANALYTICS: 'off',
  SETUP_TOKEN: 'an-invented-token-of-32-characters',
};

let folder: string;
let files: Map<string, string>;
let server: TestHarness;

/**
 * The Worker and its settings as they are deployed, with this test's build of
 * the app. The settings go in a folder of their own, because Wrangler would let
 * a developer's own .dev.vars override the values under test.
 */
async function serve(name: string, vars: Record<string, string>): Promise<TestHarness> {
  const { rawConfig } = experimental_readRawConfig({ config: 'wrangler.jsonc' });
  const configPath = join(folder, name, 'wrangler.json');
  mkdirSync(join(folder, name));
  writeFileSync(
    configPath,
    JSON.stringify({
      ...rawConfig,
      main: resolve('src/worker.ts'),
      assets: { ...rawConfig.assets, directory: resolve(folder, 'client') },
    }),
  );
  const harness = createTestHarness({ workers: [{ configPath, vars }] });
  await harness.listen();
  return harness;
}

beforeAll(async () => {
  mkdirSync('dist', { recursive: true });
  folder = mkdtempSync(join('dist', 'production-'));
  // A separate process without Vitest's variables, or Vite would build for tests.
  const { VITEST: _, ...environment } = process.env;
  execFileSync(
    'node_modules/.bin/vite',
    ['build', '--logLevel', 'error', '--outDir', join(folder, 'client')],
    {
      env: { ...environment, NODE_ENV: 'production' },
    },
  );
  files = new Map(
    globSync(`${folder}/client/**/*.*`).map((file) => [
      relative(join(folder, 'client'), file),
      readFileSync(file, 'utf8'),
    ]),
  );
  server = await serve('configured', vars);
}, 30_000);

afterAll(async () => {
  await server.close();
  rmSync(folder, { recursive: true });
});

test('leaves the design gallery out', () => {
  const everything = [...files.values()].join('\n');

  expect(everything).toContain('Counterfoil');
  expect(everything).not.toContain('Mark as watched');
  expect(everything).not.toContain('/design');
  expect(everything).not.toContain('Georgia');
});

test('preloads the Latin font and no other', () => {
  const html = files.get('index.html') ?? '';
  const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)].map(([link]) => link);

  expect(preloads).toHaveLength(1);
  const font = /href="\/([^"]+)"/.exec(preloads[0] ?? '')?.[1] ?? '';
  expect(font).toMatch(/archivo-latin-standard-normal.*\.woff2$/);
  expect(files.has(font)).toBe(true);
});

test('loads fonts from this site only', () => {
  const css = [...files].filter(([name]) => name.endsWith('.css')).map(([, source]) => source);

  expect(css.join('')).toContain('Archivo Variable');
  expect(css.join('')).not.toMatch(/url\(["']?(https?:)?\/\//);
});

test.for([
  '/api',
  '/api/missing',
  '/mcp',
  '/mcp/x',
  '/authorize',
  '/authorize/x',
  '/authorize?client_id=example',
  '/token',
  '/token/x',
  '/register',
  '/register/x',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource/mcp',
])('%s is answered by the Worker, even for a browser opening a page', async (path) => {
  const response = await server.fetch(path, {
    headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate' },
  });

  expect(response.status).toBe(404);
  expect(response.headers.get('Content-Type')).toBe('application/json');
  expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
});

test.for(['/', '/titles/example'])('%s is answered with the app', async (path) => {
  const response = await server.fetch(path, { headers: { 'Sec-Fetch-Mode': 'navigate' } });

  expect(response.status).toBe(200);
  expect(await response.text()).toContain('<div id="root">');
});

test.for(['/', '/titles/example', '/healthz', '/api/missing'])(
  '%s has every security header',
  async (path) => {
    const { headers } = await server.fetch(path);

    expect(Object.fromEntries(headers)).toMatchObject(
      Object.fromEntries(
        Object.entries(securityHeaders).map(([name, value]) => [name.toLowerCase(), value]),
      ),
    );
  },
);

test('the health check says nothing but its status', async () => {
  const response = await server.fetch('/healthz');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('the Worker logs what it did and nothing about the request', async () => {
  server.clearLogs();

  await server.fetch('/api/private-path?q=private-search', {
    method: 'POST',
    headers: { Authorization: 'Bearer private-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ reaction: 'private-reaction' }),
  });

  await expect.poll(() => JSON.stringify(server.getLogs())).toContain('unmatched');
  expect(JSON.stringify(server.getLogs())).not.toContain('private');
});

test('an invalid configuration refuses every request to the Worker without revealing a value', async () => {
  const misconfigured = await serve('misconfigured', {
    ...vars,
    PUBLIC_ORIGIN: 'private-value',
  });

  for (const path of ['/healthz', '/api/missing', '/mcp']) {
    const response = await misconfigured.fetch(path);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/private-value|PUBLIC_ORIGIN/);
  }
  await expect.poll(() => JSON.stringify(misconfigured.getLogs())).toContain('PUBLIC_ORIGIN');
  expect(JSON.stringify(misconfigured.getLogs())).not.toContain('private-value');
  await misconfigured.close();
});
