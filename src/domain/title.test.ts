import { expect, test } from 'vitest';
import { titleKindSchema, titleSchema } from './title.ts';

test('a title is a film or a series', () => {
  expect(titleKindSchema.options).toEqual(['film', 'series']);
});

test('a title has a limited number of external IDs', () => {
  const ids = (count: number) =>
    Array.from({ length: count }, (_, place) => ({ provider: 'example', externalId: `${place}` }));
  const accepts = (count: number) => titleSchema.shape.externalIds.safeParse(ids(count)).success;

  expect([accepts(50), accepts(51)]).toEqual([true, false]);
});
