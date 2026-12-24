import { expect, test } from 'vitest';
import { nameSetSchema, proseSchema, textSchema } from './record.ts';

test('text loses its outer spaces and any half of an emoji', () => {
  expect(textSchema(10).parse(' Slow \ud83d ')).toBe('Slow \ufffd');
  expect(textSchema(10).safeParse('  ').success).toBe(false);
  expect(textSchema(3).safeParse('Slow').success).toBe(false);
});

test('a set of names has each once, in a fixed order', () => {
  expect(nameSetSchema.parse(['rainy', 'cosy ', 'cosy'])).toEqual(['cosy', 'rainy']);
});

test('control characters are left out, and only prose keeps its line breaks', () => {
  const text = '\u0007One\u0000\u009b\r\nTwo\tThree\n';

  expect(textSchema(20).parse(text)).toBe('One Two Three');
  expect(proseSchema(20).parse(text)).toBe('One\nTwo Three');
  expect(proseSchema(20).safeParse('\u0007\n').success).toBe(false);
});
