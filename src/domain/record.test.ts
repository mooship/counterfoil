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

test('text loses what cannot be seen, such as hidden words and direction overrides', () => {
  const hidden = 'No\u{E0041}\u{E0042} se\u202Equels\u2066\u200B\uFE0F\u{E0100}\u200D';

  expect(textSchema(100).parse(hidden)).toBe('No sequels');
  expect(proseSchema(100).parse(hidden)).toBe('No sequels');
  expect(textSchema(10).safeParse('\u200B\u3164').success).toBe(false);
});

test.each([
  ['the flag of England', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'],
  ['the flag of Scotland', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}'],
  ['the flag of Wales', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}'],
  ['a family', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
  ['an emoji with a skin tone and a job', '\u{1F469}\u{1F3FD}\u200D\u{1F680}'],
  ['a rainbow flag', '\u{1F3F3}\uFE0F\u200D\u{1F308}'],
  ['a heart and a keycap', '\u2764\uFE0F 1\uFE0F\u20E3'],
  ['Persian', 'می\u200Cخواهم'],
  ['Devanagari', 'क्\u200Dष'],
  ['Malayalam at the end of a word', 'ന്\u200D'],
])('%s is kept', (_case, text) => {
  expect(textSchema(100).parse(text)).toBe(text);
});
