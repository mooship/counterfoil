import { expect, test } from 'vitest';
import { aYearBefore, localSeasonDateSchema } from './season.ts';

test.each([
  ['2026-12-26', '2025-12-26'],
  ['2025-02-28', '2024-02-28'],
  // There is no such day in the year before.
  ['2024-02-29', '2023-03-01'],
])('a year before %s is %s', (day, before) => {
  expect(aYearBefore(day)).toBe(before);
});

test.each([
  [1, '0001-01-01', true],
  [9999, '9999-12-31', true],
  [1, '0000-01-01', false],
  [10_000, '2027-01-01', false],
  [Number.MAX_SAFE_INTEGER, '2027-01-01', false],
])('season %s on %s can be a local date: %s', (season, date, isTaken) => {
  expect(localSeasonDateSchema.safeParse({ season, date }).success).toBe(isTaken);
});
