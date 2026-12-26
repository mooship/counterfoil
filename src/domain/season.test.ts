import { expect, test } from 'vitest';
import { aYearBefore } from './season.ts';

test.each([
  ['2026-12-26', '2025-12-26'],
  ['2025-02-28', '2024-02-28'],
  // There is no such day in the year before.
  ['2024-02-29', '2023-03-01'],
])('a year before %s is %s', (day, before) => {
  expect(aYearBefore(day)).toBe(before);
});
