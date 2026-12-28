import { expect, test } from 'vitest';
import { findRepeat, seasonFitsKind, viewingSchema } from './viewing.ts';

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

test.for([
  ['2026-12-01', 'month'],
  ['2026-01-01', 'year'],
] as const)(
  '%s with %s precision is a repeat unless it is a rewatch',
  ([watchedOn, datePrecision]) => {
    const vague = { ...onADay, watchedOn, datePrecision };

    expect(findRepeat(vague, [vague], loggedAt)).toBe(vague);
    expect(findRepeat({ ...vague, isRewatch: true }, [vague], loggedAt)).toBeNull();
  },
);

test('vague dates match by what they mean, not how they were written', () => {
  const stored = { ...onADay, watchedOn: '2026-12-01', datePrecision: 'month' } as const;

  const writtenDifferently = { ...stored, watchedOn: '2026-12-23' };

  expect(findRepeat(writtenDifferently, [stored], loggedAt)).toBe(stored);
  expect(findRepeat(stored, [writtenDifferently], loggedAt)).toBe(writtenDifferently);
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

const viewing = {
  seasonNumber: 1,
  watchedOn: '2026-12-23',
  datePrecision: 'day',
  completed: true,
  rating: 8,
  reaction: 'Loved the set design.',
};

test('a viewing may leave out what the owner did not say', () => {
  const bare = {
    seasonNumber: null,
    watchedOn: null,
    datePrecision: 'unknown',
    completed: true,
    rating: null,
    reaction: null,
  };

  expect(viewingSchema.parse(viewing)).toEqual({ ...viewing, reasons: [] });
  expect(viewingSchema.parse(bare)).toEqual({ ...bare, reasons: [] });
});

test('season 0 holds specials', () => {
  expect(viewingSchema.safeParse({ ...viewing, seasonNumber: 0 }).success).toBe(true);
});

test.for([
  { seasonNumber: -1 },
  { seasonNumber: 1.5 },
  { rating: 11 },
  { watchedOn: null },
  { reaction: '   ' },
  { reaction: 'a'.repeat(4001) },
])('rejects a viewing with %j', (change) => {
  expect(viewingSchema.safeParse({ ...viewing, ...change }).success).toBe(false);
});
