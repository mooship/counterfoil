import type { ProxyOptions } from 'vite';
import { expect, test } from 'vitest';
import { experimental_readRawConfig } from 'wrangler';
import { appPagePaths } from '#api/app-pages.ts';
import { devProxy } from '../vite.config.ts';

test('the development client leaves to the Worker what the Worker serves', () => {
  const { rawConfig } = experimental_readRawConfig({ config: 'wrangler.jsonc' });
  const first = rawConfig.assets?.run_worker_first;
  const listed = Array.isArray(first) ? first : [];
  // Every screen reaches the Worker when deployed, and comes from this server in development.
  expect(listed).toEqual(expect.arrayContaining([...appPagePaths]));
  const roots = listed
    .filter((path) => !appPagePaths.includes(path))
    .map((path) => path.replace(/\/\*$/, ''));
  const proxy: Record<string, string | ProxyOptions> = devProxy;

  expect(roots).not.toEqual([]);
  // The page at /authorize is the built app, whose script is there.
  expect(new Set(Object.keys(proxy))).toEqual(new Set([...roots, '/assets']));
});
