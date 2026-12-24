import { expect, test } from 'vitest';
import { findRepeat, seasonFitsKind, seasonNumberSchema } from './viewing.ts';

const loggedAt = new Date('2026-12-24T10:00:00Z');
const minutesLater = (minutes: number) => new Date(loggedAt.getTime() + minutes * 60_000);

const onADay = {
  seasonNumber: null,
  watchedOn: '2026-12-23',
  datePrecision: 'day',
  createdAt: loggedAt,
} as const;
const undated = { ...onADay, watchedOn: null, datePrecision: 'unknown' } as const;

test('the same known date is a repeat, however much later it is logged', () => {
  expect(findRepeat(onADay, [onADay], minutesLater(60 * 24 * 365))).toBe(onADay);
});

test('two viewings cannot share a title, season and day, even as a rewatch', () => {
  expect(findRepeat({ ...onADay, isRewatch: true }, [onADay], loggedAt)).toBe(onADay);
});

test('another day or season is a new viewing', () => {
  expect(findRepeat({ ...onADay, watchedOn: '2026-12-22' }, [onADay], loggedAt)).toBeNull();
  expect(findRepeat({ ...onADay, seasonNumber: 2 }, [onADay], loggedAt)).toBeNull();
});

test('the first of a month is not the same as some time that month', () => {
  const inDecember = { ...onADay, watchedOn: '2026-12-01', datePrecision: 'month' } as const;
  const onTheFirst = { ...onADay, watchedOn: '2026-12-01' };

  expect(findRepeat(inDecember, [onTheFirst], loggedAt)).toBeNull();
});

test('a vague date is a repeat unless it is said to be a rewatch', () => {
  const inDecember = { ...onADay, watchedOn: '2026-12-01', datePrecision: 'month' } as const;

  expect(findRepeat(inDecember, [inDecember], loggedAt)).toBe(inDecember);
  expect(findRepeat({ ...inDecember, isRewatch: true }, [inDecember], loggedAt)).toBeNull();
});

test('vague dates match by what they mean, not how they were written', () => {
  const stored = { ...onADay, watchedOn: '2026-12-01', datePrecision: 'month' } as const;

  expect(findRepeat({ ...stored, watchedOn: '2026-12-23' }, [stored], loggedAt)).toBe(stored);
});

test('an unknown date is a repeat for ten minutes', () => {
  expect(findRepeat(undated, [undated], minutesLater(10))).toBe(undated);
  expect(findRepeat(undated, [undated], minutesLater(10.01))).toBeNull();
});

test('an unknown date is not a repeat when it is said to be a rewatch', () => {
  expect(findRepeat({ ...undated, isRewatch: true }, [undated], loggedAt)).toBeNull();
});

test('films have no season and series need one', () => {
  expect(seasonFitsKind('film', null)).toBe(true);
  expect(seasonFitsKind('film', 1)).toBe(false);
  expect(seasonFitsKind('series', 1)).toBe(true);
  expect(seasonFitsKind('series', null)).toBe(false);
});

test('season 0 holds specials, and seasons are whole numbers', () => {
  expect(seasonNumberSchema.safeParse(0).success).toBe(true);
  expect(seasonNumberSchema.safeParse(-1).success).toBe(false);
  expect(seasonNumberSchema.safeParse(1.5).success).toBe(false);
});
