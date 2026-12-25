import { afterEach, beforeEach, expect, test } from 'vitest';
import { chooseTheme } from './theme.ts';

beforeEach(() => {
  for (const scheme of ['light', 'dark']) {
    const meta = document.head.appendChild(document.createElement('meta'));
    meta.name = 'theme-color';
    meta.dataset['scheme'] = scheme;
  }
});

afterEach(() => {
  chooseTheme('system');
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.remove();
});

const media = () =>
  [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.media);

test('the bar above an installed app follows a chosen theme', () => {
  chooseTheme('dark');
  expect(media()).toEqual(['not all', 'all']);

  chooseTheme('light');
  expect(media()).toEqual(['all', 'not all']);

  chooseTheme('system');
  expect(media()).toEqual(['(prefers-color-scheme: light)', '(prefers-color-scheme: dark)']);
});
