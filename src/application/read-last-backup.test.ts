import { expect, test } from 'vitest';
import { readLastBackup } from './read-last-backup.ts';

const now = new Date('2026-12-24T12:00:00.000Z');
const DAY = 24 * 60 * 60_000;
const ago = (milliseconds: number) => new Date(now.getTime() - milliseconds);

const read = (takenAt: Date | null) =>
  readLastBackup({ backups: { readTakenAt: async () => takenAt }, now: () => now });

test.for([
  ['just now', 0, false],
  ['a moment short of 14 days ago', 14 * DAY - 1, false],
  ['14 days ago', 14 * DAY, true],
  ['long ago', 90 * DAY, true],
] as const)('a backup taken %s is told with whether it is overdue', async ([, age, isOverdue]) => {
  expect(await read(ago(age))).toEqual({ takenAt: ago(age), isOverdue });
});

test.for([
  ['nothing', null],
  ['a time to come', ago(-1)],
  ['no date at all', new Date(Number.NaN)],
] as const)('%s on record does not hide the warning', async ([, takenAt]) => {
  expect(await read(takenAt)).toEqual({ takenAt: null, isOverdue: true });
});
