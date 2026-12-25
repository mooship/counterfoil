import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const keysOf = (file: string) =>
  Object.keys(JSON.parse(readFileSync(file, 'utf8'))).filter((key) => key !== '$schema');

const english = keysOf('messages/en.json');

const sources = globSync('src/client/**/*.{ts,tsx}', {
  exclude: ['src/client/paraglide/**', '**/*.test.{ts,tsx}'],
});
const used = new Set(
  sources.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/\bm\.([a-z][a-z0-9_]*)/g)].map(([, key]) => key),
  ),
);

test('the message compiler runs no plugin from the network', () => {
  const { modules } = JSON.parse(readFileSync('project.inlang/settings.json', 'utf8'));

  // An address here would be fetched and run, with Node's full rights, on install and build.
  expect(modules.length).toBeGreaterThan(0);
  for (const module of modules) expect(module).toMatch(/^\.\/node_modules\//);
});

test('every message that the client asks for is there', () => {
  expect(used.size).toBeGreaterThan(0);
  expect([...used].filter((key) => !english.includes(key ?? ''))).toEqual([]);
});

test('every message is asked for', () => {
  expect(english.filter((key) => !used.has(key))).toEqual([]);
});

test.for(globSync('messages/*.json'))('%s has the same messages as the English', (file) => {
  expect(keysOf(file).toSorted()).toEqual(english.toSorted());
});
