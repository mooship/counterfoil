import { expect, test } from 'vitest';
import { createAppRouter } from '../frame/routes.tsx';
import { shellPaths } from './shell-paths.ts';

/** Each address of a screen, with something in place of what a route takes from it. */
const screens = Object.keys(createAppRouter().routesByPath)
  .filter((path) => path !== '/setup' && path !== '/$')
  .map((path) => path.replaceAll(/\$\w+/g, 'example'));

test('every screen of the app opens without a connection', () => {
  expect(screens.length).toBeGreaterThan(5);
  expect(screens.filter((path) => !shellPaths.test(path))).toEqual([]);
});

test.for([
  '/api',
  '/api/stubs',
  '/mcp',
  '/authorize',
  '/token',
  '/register',
  '/setup',
  '/setup/',
  '/health',
  '/healthz',
  '/.well-known/oauth-authorization-server',
  '/cdn-cgi/rum',
  '/manifest.webmanifest',
  '/sw.js',
  '/robots.txt',
  '/llms.txt',
  '/third-party-notices.txt',
  '/source',
  '/source/licence',
  '/titles/a/b',
])('%s is not a screen', (path) => {
  expect(shellPaths.test(path)).toBe(false);
});
