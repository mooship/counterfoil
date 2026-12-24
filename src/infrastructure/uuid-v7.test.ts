import { expect, test } from 'vitest';
import { idSchema } from '#domain/record.ts';
import { createUuidV7 } from './uuid-v7.ts';

function generatorAt(times: number[]) {
  let last = 0;
  return createUuidV7({
    now: () => {
      last = times.shift() ?? last;
      return last;
    },
    randomBytes: (length) => new Uint8Array(length).fill(0xff),
  });
}

test('an ID holds the time, the version, a count and random bits', () => {
  const newId = generatorAt([Date.UTC(2026, 11, 24)]);

  expect(newId()).toBe('01a2a558-f400-7000-bfff-ffffffffffff');
  expect(newId()).toBe('01a2a558-f400-7001-bfff-ffffffffffff');
});

test('IDs are valid and sort in the order they were made, even within a millisecond', () => {
  const newId = generatorAt([1000]);

  const ids = Array.from({ length: 5000 }, () => newId());

  expect(ids.every((id) => idSchema.safeParse(id).success)).toBe(true);
  expect(ids.toSorted()).toEqual(ids);
  expect(new Set(ids).size).toBe(ids.length);
});

test('a clock set back does not put new IDs before old ones', () => {
  const newId = generatorAt([2000, 1000, 2001]);

  const ids = [newId(), newId(), newId()];

  expect(ids.toSorted()).toEqual(ids);
});
