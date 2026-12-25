import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { todayIn, yesterdayIn } from './day.ts';
import { knownPartOf, timeZoneSchema, viewingDateSchema } from './viewing-date.ts';

test.for([
  { watchedOn: '2026-12-23', datePrecision: 'day' },
  { watchedOn: '2026-12-01', datePrecision: 'month' },
  { watchedOn: '2026-01-01', datePrecision: 'year' },
  { watchedOn: null, datePrecision: 'unknown' },
])('accepts $watchedOn with $datePrecision precision', (date) => {
  expect(viewingDateSchema.parse(date)).toEqual(date);
});

test.for([
  { watchedOn: null, datePrecision: 'day' },
  { watchedOn: '2026-12-23', datePrecision: 'unknown' },
  { datePrecision: 'unknown' },
  { watchedOn: '2026-02-30', datePrecision: 'day' },
  { watchedOn: '2026-12', datePrecision: 'month' },
  { watchedOn: '2026-12-23T10:00:00Z', datePrecision: 'day' },
])('rejects $watchedOn with $datePrecision precision', (date) => {
  expect(viewingDateSchema.safeParse(date).success).toBe(false);
});

test.for([
  ['day', '2026-12-23'],
  ['month', '2026-12-01'],
  ['year', '2026-01-01'],
] as const)('keeps only what %s precision knows', ([datePrecision, watchedOn]) => {
  expect(knownPartOf({ watchedOn: '2026-12-23', datePrecision })).toBe(watchedOn);
});

test('an unknown date stays unknown', () => {
  expect(knownPartOf({ watchedOn: null, datePrecision: 'unknown' })).toBeNull();
});

const knownDate = fc.record({
  watchedOn: fc
    .date({ min: new Date('1900-01-01'), max: new Date('2100-12-31'), noInvalidDate: true })
    .map((date) => date.toISOString().slice(0, 10)),
  datePrecision: fc.constantFrom('day', 'month', 'year'),
});

test('reducing precision is valid, stable and never moves a date later', async () => {
  await fc.assert(
    fc.property(knownDate, (date) => {
      const reduced = { ...date, watchedOn: String(knownPartOf(date)) };

      expect(viewingDateSchema.parse(reduced)).toEqual(reduced);
      expect(knownPartOf(reduced)).toBe(reduced.watchedOn);
      expect(reduced.watchedOn <= date.watchedOn).toBe(true);
      expect(reduced.watchedOn.slice(0, 4)).toBe(date.watchedOn.slice(0, 4));
    }),
  );
});

test.for([
  ['Europe/Helsinki', '2026-12-23T21:59:59Z', '2026-12-23', '2026-12-22'],
  ['Europe/Helsinki', '2026-12-23T22:00:00Z', '2026-12-24', '2026-12-23'],
  ['America/Los_Angeles', '2027-01-01T07:59:59Z', '2026-12-31', '2026-12-30'],
  // British Summer Time begins at 01:00 UTC on this day.
  ['Europe/London', '2026-03-28T23:59:59Z', '2026-03-28', '2026-03-27'],
  ['Europe/London', '2026-03-29T23:00:00Z', '2026-03-30', '2026-03-29'],
  // It ends at 01:00 UTC on this day, which is 25 hours long.
  ['Europe/London', '2026-10-25T23:30:00Z', '2026-10-25', '2026-10-24'],
  // The first and the last place on earth where a day begins, 25 hours apart.
  ['Pacific/Kiritimati', '2026-12-24T09:59:59Z', '2026-12-24', '2026-12-23'],
  ['Pacific/Kiritimati', '2026-12-24T10:00:00Z', '2026-12-25', '2026-12-24'],
  ['Pacific/Pago_Pago', '2026-12-24T10:59:59Z', '2026-12-23', '2026-12-22'],
  ['Pacific/Pago_Pago', '2026-12-24T11:00:00Z', '2026-12-24', '2026-12-23'],
  ['UTC', '2028-03-01T00:00:00Z', '2028-03-01', '2028-02-29'],
] as const)('in %s at %s, today is %s and yesterday %s', ([zone, now, today, yesterday]) => {
  expect(todayIn(zone, new Date(now))).toBe(today);
  expect(yesterdayIn(zone, new Date(now))).toBe(yesterday);
});

test('accepts only real time zones', () => {
  expect(timeZoneSchema.safeParse('Europe/Helsinki').success).toBe(true);
  expect(timeZoneSchema.safeParse('Middle/Earth').success).toBe(false);
  expect(timeZoneSchema.safeParse('').success).toBe(false);
  // An offset would be wrong for half the year wherever the clocks change.
  expect(timeZoneSchema.safeParse('+02:00').success).toBe(false);
});
