import { describe, expect, test } from 'vitest';
import {
  ratedAfterSeason,
  type SeasonProgressInput,
  seasonProgress,
  statusAfterSeasons,
} from './season-progress.ts';

const now = new Date('2026-12-28T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
const season = (number: number, premieredOn: string | null = `20${10 + number}-01-01`) => ({
  number,
  premieredOn,
});
const finished = (...numbers: number[]) =>
  numbers.map((seasonNumber) => ({ seasonNumber, completed: true }));

const progress = (over: Partial<SeasonProgressInput> = {}) =>
  seasonProgress({
    status: 'watching',
    titleEndYear: null,
    refresh: { answeredAt: now, endYear: null },
    seasons: [season(1), season(2), season(3)],
    viewings: [],
    today: '2026-12-28',
    now,
    ...over,
  });

describe('the next season', () => {
  test.for([
    ['nothing is finished', [], 1],
    ['one is finished', finished(1), 2],
    ['the series was picked up midway', finished(2), 3],
    ['an early one is watched again', finished(1, 1, 2), 3],
    ['the last is finished', finished(3), null],
    ['one was not finished', [{ seasonNumber: 1, completed: false }], 1],
    ['only specials are watched', finished(0), 1],
  ] as const)('when %s', ([, viewings, expected]) => {
    expect(progress({ viewings }).nextSeason).toBe(expected);
  });

  test('is none while it is still to come, or has no date', () => {
    for (const premieredOn of ['2026-12-29', null]) {
      const seasons = [season(1), season(2, premieredOn)];
      expect(progress({ seasons, viewings: finished(1) }).nextSeason).toBeNull();
    }
  });

  test('is out on the day that it premieres, and without a date once a later one is out', () => {
    expect(progress({ seasons: [season(1, '2026-12-28')] }).nextSeason).toBe(1);
    expect(progress({ seasons: [season(1, null), season(2)] }).nextSeason).toBe(1);
  });

  test('is never a special', () => {
    expect(progress({ seasons: [season(0, '2020-01-01'), season(1)] }).unloggedSeasons).toEqual([
      1,
    ]);
  });
});

describe('the list of seasons', () => {
  const state = (over: Partial<SeasonProgressInput>) => progress(over).seasonList;

  test('is missing with no answer or no numbered season', () => {
    expect(state({ refresh: null })).toBe('missing');
    expect(state({ seasons: [season(0)] })).toBe('missing');
    expect(progress({ refresh: null })).toMatchObject({ nextSeason: null, unloggedSeasons: [] });
  });

  test.for([
    ['14 days', 14, null, null, 'known'],
    ['15 days', 15, null, null, 'old'],
    ['an answer still to come, as an imported file may say', -1, null, null, 'old'],
    ['98 days of an ended series', 98, 2020, null, 'known'],
    ['99 days of an ended series', 99, 2020, null, 'old'],
    ['15 days of a series that ends later', 15, 2027, null, 'old'],
    ['a year, where the title says that it is over', 365, null, 2026, 'known'],
  ] as const)('is judged by its age: %s', ([, days, endYear, titleEndYear, expected]) => {
    expect(state({ refresh: { answeredAt: daysAgo(days), endYear }, titleEndYear })).toBe(expected);
  });

  test('gives no next season once it is old, but still says what is up to date', () => {
    const refresh = { answeredAt: daysAgo(30), endYear: null };
    expect(progress({ refresh, viewings: finished(1) }).nextSeason).toBeNull();
    expect(progress({ refresh, viewings: finished(1, 2, 3) }).isUpToDate).toBe(true);
  });
});

describe('up to date', () => {
  const all = finished(1, 2, 3);

  test('is every season that is out finished, of a series being watched', () => {
    expect(progress({ viewings: all })).toMatchObject({ isUpToDate: true, unloggedSeasons: [] });
    expect(progress({ viewings: finished(3) })).toMatchObject({
      isUpToDate: false,
      unloggedSeasons: [1, 2],
    });
  });

  test('takes no account of a season still to come', () => {
    const seasons = [season(1), season(2, '2027-01-01'), season(3, null)];
    expect(progress({ seasons, viewings: finished(1) }).isUpToDate).toBe(true);
  });

  test.for(['want', 'watched', 'paused', 'dropped', null] as const)('is not for %s', (status) => {
    expect(progress({ viewings: all, status }).isUpToDate).toBe(false);
  });

  test('is not without a list, or a season that is out', () => {
    expect(progress({ viewings: all, refresh: null }).isUpToDate).toBe(false);
    expect(progress({ seasons: [season(1, '2027-01-01')] }).isUpToDate).toBe(false);
  });

  test('is not for a series that has ended', () => {
    expect(progress({ viewings: all, titleEndYear: 2026 }).isUpToDate).toBe(false);
    const refresh = { answeredAt: now, endYear: 2025 };
    expect(progress({ viewings: all, refresh }).isUpToDate).toBe(false);
  });

  test('is for a series in its last year that has a season still to come', () => {
    const seasons = [season(1), season(2, '2027-01-01')];
    const input = { seasons, viewings: finished(1), titleEndYear: 2026 };
    expect(progress(input).isUpToDate).toBe(true);
    expect(progress({ ...input, titleEndYear: 2027, seasons: [season(1)] }).isUpToDate).toBe(true);
  });
});

test('a finished season leaves a series being watched, unless it has ended and all is seen', () => {
  const known = { refresh: { answeredAt: now, endYear: 2025 }, titleEndYear: null };
  const seasons = [season(1), season(2)];
  const after = (viewings: ReturnType<typeof finished>, over: object = {}) =>
    statusAfterSeasons({ ...known, seasons, viewings, today: '2026-12-28', ...over });

  expect(after(finished(1, 2))).toBe('watched');
  expect(after(finished(2))).toBe('watching');
  expect(after(finished(1, 2), { refresh: { answeredAt: now, endYear: null } })).toBe('watching');
  expect(after(finished(1), { seasons: [season(1), season(2, '2027-01-01')] })).toBe('watching');
});

describe('the season that an overall rating or thoughts came after', () => {
  const unsaid = { rating: null, reaction: null, reasons: [], ratedAfterSeason: null };
  const said = { rating: 8, reaction: null, reasons: [], ratedAfterSeason: 1 };
  const marker = (over: object) =>
    ratedAfterSeason({
      kind: 'series',
      before: said,
      after: said,
      viewings: finished(0, 1, 2),
      ...over,
    });

  test('stays unless one of them is written as something else', () => {
    expect(marker({})).toBe(1);
    expect(marker({ after: { ...said, rating: 9 } })).toBe(2);
    expect(marker({ after: { ...said, reaction: 'Better' } })).toBe(2);
    expect(marker({ before: null })).toBe(2);
  });

  test('is not known for a film, with nothing finished, or with both cleared', () => {
    const changed = { ...said, rating: 9 };
    expect(marker({ kind: 'film', after: changed })).toBeNull();
    expect(marker({ after: changed, viewings: finished(0) })).toBeNull();
    expect(marker({ after: unsaid })).toBeNull();
    expect(marker({ before: null, after: unsaid })).toBeNull();
  });
});
