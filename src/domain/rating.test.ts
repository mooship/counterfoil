import { expect, test } from 'vitest';
import { overallRatingAfterViewing } from './overall-rating.ts';
import { ratingSchema } from './rating.ts';

test.for([1, 7, 10, null])('accepts %s', (rating) => {
  expect(ratingSchema.safeParse(rating).success).toBe(true);
});

test.for([0, 11, 7.5, -1, '7', Number.NaN, undefined])('rejects %s', (rating) => {
  expect(ratingSchema.safeParse(rating).success).toBe(false);
});

const firstFilmViewing = {
  kind: 'film',
  overall: null,
  viewing: 8,
  isFirstViewing: true,
} as const;

test("a film's first viewing fills an empty overall rating", () => {
  expect(overallRatingAfterViewing(firstFilmViewing)).toBe(8);
});

test('an existing overall rating never changes', () => {
  expect(overallRatingAfterViewing({ ...firstFilmViewing, overall: 5 })).toBe(5);
});

test('a rewatch does not fill the overall rating', () => {
  expect(overallRatingAfterViewing({ ...firstFilmViewing, isFirstViewing: false })).toBeNull();
});

test('a season does not fill the overall rating of its series', () => {
  expect(overallRatingAfterViewing({ ...firstFilmViewing, kind: 'series' })).toBeNull();
});
