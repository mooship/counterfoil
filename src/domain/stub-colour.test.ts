import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { stubColourFor, stubColourSchema } from './stub-colour.ts';

test('a title keeps its colour between releases', () => {
  expect(stubColourFor('0197b0a2-7c1e-7000-8000-000000000001')).toBe(2);
});

test('every title has a permitted colour', async () => {
  await fc.assert(
    fc.property(fc.uuid(), (id) => stubColourSchema.safeParse(stubColourFor(id)).success),
  );
});

test('spreads colours evenly across titles added one after another', () => {
  const colours = Array.from({ length: 600 }, (_, index) =>
    stubColourFor(`0197b0a2-7c1e-7000-8000-${String(index).padStart(12, '0')}`),
  );
  const counts = [1, 2, 3, 4, 5, 6].map((colour) => colours.filter((c) => c === colour).length);

  expect(Math.min(...counts)).toBeGreaterThan(60);
});
