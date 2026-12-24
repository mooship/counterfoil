import * as fc from 'fast-check';
import { expect, test, vi } from 'vitest';
import { nameSetSchema, proseSchema, textSchema } from './record.ts';

test('text loses its outer spaces and any half of an emoji', () => {
  expect(textSchema(10).parse(' Slow \ud83d ')).toBe('Slow \ufffd');
  expect(textSchema(10).safeParse('  ').success).toBe(false);
  expect(textSchema(3).safeParse('Slow').success).toBe(false);
});

test.each([
  ['text', textSchema(100)],
  ['prose', proseSchema(100)],
  ['a set of names', nameSetSchema],
])('%s far too long is refused before it is cleaned', (_case, schema) => {
  const normalize = vi.spyOn(String.prototype, 'normalize');
  const text = '\u0301\u0316'.repeat(50_000);

  const { success } = schema.safeParse(schema === nameSetSchema ? [text] : text);
  const cleanings = normalize.mock.calls.length;
  normalize.mockRestore();

  expect([success, cleanings]).toEqual([false, 0]);
});

test.each([
  ['Vietnamese', '\u1EBF'],
  ['Korean', '\uD55C\uAE00'],
])('%s that fits once its accents are joined is kept', (_case, written) => {
  const text = written.repeat(50);

  expect(textSchema(text.length).parse(text.normalize('NFD'))).toBe(text);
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

test('a line or paragraph separator is a space in text of one line', () => {
  expect(textSchema(20).parse('One\u2028Two\u2029Three')).toBe('One Two Three');
});

test.each([
  ['Latin letters', 'a\u200Cb\u200Dc', 'abc'],
  ['an accented letter', 'cafe\u0301\u200C', 'caf\u00E9'],
  ['an accent that joins its letter once cleaned', 'a\u200B\u0308\u200D', '\u00E4'],
  ['marks that change places once cleaned', '\u0301\u200D\u200C\u094D\u200D', '\u094D\u0301'],
  ['Greek and Cyrillic', 'α\u200Cβ ж\u200Dд', 'αβ жд'],
  ['Han', '東\u200D京', '東京'],
])('a joiner is left out between %s, which do not need one', (_case, text, kept) => {
  expect(textSchema(100).parse(text)).toBe(kept);
});

test('no more marks stay on a letter than Unicode allows in a stream', () => {
  const piled = `a${'\u0315'.repeat(500)}${'\u0316'.repeat(500)}b`;
  const spread = `a${`${'\u0315'.repeat(20)}\u200B`.repeat(20)}b`;

  for (const text of [piled, spread]) {
    const kept = proseSchema(1000).parse(text);
    expect(kept).toMatch(/^a\p{M}{30}b$/u);
  }
});

test('cleaning text twice changes nothing', async () => {
  const piece = fc.constantFrom(
    ...['a', 'e', ' ', '\n', '\t', '1', '<', '\u0301', '\u0308', '\u034F', '\u200B'],
    ...['\u200C', '\u200D', '\u202E', '\u2028', '\u2029', '\uFE0F', '\u{E0067}', '\u{1F3F4}'],
    ...['\u{1F468}', '\u{1F3FD}', 'م', '\u064E', 'क', '\u094D', 'ν', '\u1100', '\u1161'],
  );
  const text = fc.oneof(
    fc.array(piece, { maxLength: 8 }).map((pieces) => pieces.join('')),
    fc.string({ unit: 'binary', maxLength: 8 }),
  );

  await fc.assert(
    fc.property(text, (written) => {
      for (const schema of [textSchema(100), proseSchema(100)]) {
        const once = schema.safeParse(written);
        if (once.success) expect(schema.parse(once.data)).toBe(once.data);
      }
    }),
    { numRuns: 5000 },
  );
});
