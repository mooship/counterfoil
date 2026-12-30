import { expect, test } from 'vitest';
import { light } from './themes/light.ts';

/** What is built of the tokens. SPEC.md 8.5 keeps these out of their names. */
const PARTS = [
  'button',
  'chip',
  'field',
  'pill',
  'rail',
  'search',
  'sheet',
  'stub',
  'tab',
  'ticket',
];

test('no token is named after a part of the app', () => {
  const named = Object.values(light)
    .flatMap((group) => Object.keys(group))
    .filter((name) => name.split(/(?=[A-Z])/).some((word) => PARTS.includes(word.toLowerCase())));

  expect(named).toEqual([]);
});
