import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { IMAGE } from '../visual/image.ts';

const { devDependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
  devDependencies: Record<string, string>;
};

test('the pictures are taken with the browsers of the installed Playwright', () => {
  const tag = /^mcr\.microsoft\.com\/playwright:v([\d.]+)-noble@sha256:[0-9a-f]{64}$/.exec(IMAGE);

  expect(tag?.[1]).toBe(devDependencies['@playwright/test']);
  expect(tag?.[1]).toBe(devDependencies['playwright']);
});
