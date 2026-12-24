import { expect, test } from 'vitest';
import { titleKindSchema } from './title.ts';

test('a title is a film or a series', () => {
  expect(titleKindSchema.options).toEqual(['film', 'series']);
});
