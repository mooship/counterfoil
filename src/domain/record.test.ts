import { expect, test } from 'vitest';
import { nameSetSchema, textSchema } from './record.ts';

test('text loses its outer spaces and any half of an emoji', () => {
  expect(textSchema(10).parse(' Slow \ud83d ')).toBe('Slow \ufffd');
  expect(textSchema(10).safeParse('  ').success).toBe(false);
  expect(textSchema(3).safeParse('Slow').success).toBe(false);
});

test('a set of names has each once, in a fixed order', () => {
  expect(nameSetSchema.parse(['rainy', 'cosy ', 'cosy'])).toEqual(['cosy', 'rainy']);
});
