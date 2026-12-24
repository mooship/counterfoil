import type { ProxyOptions } from 'vite';
import { expect, test } from 'vitest';
import { experimental_readRawConfig } from 'wrangler';
import viteConfig from '../vite.config.ts';

test('the development client leaves to the Worker what the Worker serves', () => {
  const { rawConfig } = experimental_readRawConfig({ config: 'wrangler.jsonc' });
  const first = rawConfig.assets?.run_worker_first;
  const roots = Array.isArray(first) ? first.map((path) => path.replace(/\/\*$/, '')) : [];
  const proxy = (viteConfig as { server: { proxy: Record<string, string | ProxyOptions> } }).server
    .proxy;

  expect(roots).not.toEqual([]);
  // The page at /authorize is the built app, whose script is there.
  expect(new Set(Object.keys(proxy))).toEqual(new Set([...roots, '/assets']));
});
