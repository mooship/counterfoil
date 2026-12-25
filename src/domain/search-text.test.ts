import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { foldedWordsIn, foldWord, nameKey, wordsIn } from './search-text.ts';

test('words are runs of letters and digits', () => {
  expect(wordsIn('Say "Lantern": it\'s 24-hour, 東京!')).toEqual([
    ...['Say', 'Lantern', 'it', 's', '24', 'hour', '東京'],
  ]);
  expect(wordsIn('?! … "" *')).toEqual([]);
});

test('no word holds anything that means something to a search', async () => {
  await fc.assert(
    fc.property(fc.string({ unit: 'binary' }), (text) => {
      for (const word of wordsIn(text)) expect(word).toMatch(/^[\p{L}\p{M}\p{N}\p{Co}]+$/u);
    }),
  );
});

test('case is ignored, and accents on Latin letters, however they are written', () => {
  for (const text of ['SH\u014cGUN', 'Sho\u0304gun', 'shogun'])
    expect(foldWord(text)).toBe('shogun');
  expect(foldWord('\u0130zmir')).toBe('izmir');
  expect(foldWord('\u039f\u0394\u039f\u03a3')).toBe(foldWord('\u03bf\u03b4\u03bf\u03c2'));
});

test('marks that make another letter are kept', () => {
  expect(foldWord('\u041c\u043e\u0439')).not.toBe(foldWord('\u043c\u043e\u0438'));
  expect(foldWord('\u304c')).not.toBe(foldWord('\u304b'));
  expect(wordsIn('\u0915\u093f\u0924\u093e\u092c \u0e23\u0e49\u0e32\u0e19')).toHaveLength(2);
  expect(wordsIn('a \u0304 b')).toEqual(['a', 'b']);
});

test('names have the same key if their words are the same', () => {
  expect(nameKey('Sh\u014dgun: Part 2')).toBe(nameKey('shogun part 2'));
  expect(nameKey('Dark')).not.toBe(nameKey('Dark Matter'));
  expect(nameKey('?')).toBe('?');
});

test('folding a text in one pass gives the words that folding each word does', async () => {
  await fc.assert(
    fc.property(fc.string({ unit: 'binary' }), (text) => {
      expect(foldedWordsIn(text)).toEqual(wordsIn(text).map(foldWord));
    }),
    { numRuns: 1000 },
  );
});
