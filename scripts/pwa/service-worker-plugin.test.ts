/*
 * That whatever a kept app is made of, or is served with, gives its worker another version. A
 * worker whose sw.js has not changed is never installed, and devices keep what they have.
 */
import type * as Fs from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { serviceWorker } from './service-worker-plugin.ts';

/** What the plugin reads, other than the bundle, as a test would have it changed. */
const changed = vi.hoisted(() => ({ files: new Map<string, string>(), screens: /^\/$/ }));

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof Fs>();
  return {
    ...fs,
    readFileSync: (path: string, encoding?: 'utf8') =>
      changed.files.get(path) ??
      (encoding ? fs.readFileSync(path, encoding) : fs.readFileSync(path)),
  };
});
vi.mock('../../src/client/pwa/shell-paths.ts', () => ({
  get shellPaths() {
    return changed.screens;
  },
}));

beforeEach(() => {
  vi.stubEnv('WEB_ANALYTICS', 'off');
});

afterEach(() => {
  vi.unstubAllEnvs();
  changed.files.clear();
  changed.screens = /^\/$/;
});

/** The version in the sw.js that a build with this page and this other file writes. */
function versionOf({ page = '<html></html>', asset = 'assets/app-1.js' } = {}): string {
  const written: string[] = [];
  const hook = serviceWorker().generateBundle as {
    handler: (this: unknown, options: unknown, bundle: unknown) => void;
  };
  hook.handler.call(
    { emitFile: ({ source }: { source: string }) => written.push(source) },
    {},
    { 'index.html': { type: 'asset', source: page }, [asset]: { type: 'chunk' } },
  );
  const [, version] = /^const VERSION = '(\w+)';/.exec(written[0] ?? '') ?? [];
  expect(version).toBeDefined();
  return version ?? '';
}

test('the same build gets the same version', () => {
  expect(versionOf()).toBe(versionOf());
});

test.for<[string, () => string]>([
  ['the names of the built files', () => versionOf({ asset: 'assets/app-2.js' })],
  ['the page', () => versionOf({ page: '<html lang="en"></html>' })],
  ...['public/theme.js', 'public/_headers', 'src/client/pwa/service-worker.js'].map(
    (file): [string, () => string] => [
      file,
      () => {
        changed.files.set(file, 'other');
        return versionOf();
      },
    ],
  ),
  [
    'the policy that analytics asks for',
    () => {
      vi.stubEnv('WEB_ANALYTICS', 'on');
      return versionOf();
    },
  ],
  [
    'the addresses that are screens',
    () => {
      changed.screens = /^\/other$/;
      return versionOf();
    },
  ],
])('a change to %s makes another version', ([, build]) => {
  const before = versionOf();

  expect(build()).not.toBe(before);
});
