import { expect, test } from 'vitest';
import { isPossibleYear } from './bounds.ts';

test.for([
  [1799, false],
  [1800, true],
  [2099, true],
  [2100, false],
  [20, false],
  [1999.5, false],
  [Number.NaN, false],
])('%s as a year of release is possible: %s', ([year, is]) => {
  expect(isPossibleYear(Number(year))).toBe(is);
});
