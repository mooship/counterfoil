import { expect, test } from 'vitest';
import { formatDate } from '../i18n/locale.ts';
import { newestFirst, seasonRows } from './title-data.ts';

test.for([
  ['day', '2026-12-24', '24 December 2026'],
  ['month', '2026-12-01', 'December 2026'],
  ['year', '2024-01-01', '2024'],
] as const)('a date known to the %s says no more than that', ([precision, stored, said]) => {
  expect(formatDate(stored, precision)).toBe(said);
});

const viewing = (watchedOn: string | null, over: object = {}) => ({
  watchedOn,
  createdAt: '2026-01-01T00:00:00.000Z',
  seasonNumber: null as number | null,
  rating: null as number | null,
  ...over,
});

test('viewings are newest first, and those with no date come last', () => {
  const later = viewing(null, { createdAt: '2026-02-01T00:00:00.000Z' });
  const listed = [viewing(null), viewing('2024-01-01'), later, viewing('2026-03-05')];

  expect(newestFirst(listed)).toEqual([listed[3], listed[1], later, listed[0]]);
});

test('each season has the rating of the newest viewing of it that has one', () => {
  const seasons = [1, 2].map((number) => ({ number, isNew: number === 2 }));
  const viewings = [
    viewing('2024-01-01', { seasonNumber: 1, rating: 6 }),
    viewing('2025-01-01', { seasonNumber: 1, rating: 8 }),
    viewing('2026-01-01', { seasonNumber: 1 }),
    viewing('2026-01-01', { seasonNumber: 0, rating: 3 }),
    viewing('2026-01-01', { seasonNumber: 4 }),
  ];

  expect(
    seasonRows(seasons, viewings).map(({ number, rating, isWatched, season }) => [
      number,
      rating,
      isWatched,
      season?.isNew ?? null,
    ]),
  ).toEqual([
    // Specials after the seasons, and one that only a viewing knows of.
    [1, 8, true, false],
    [2, null, false, true],
    [4, null, true, null],
    [0, 3, true, null],
  ]);
});
