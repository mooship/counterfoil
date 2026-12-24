import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import { foldWord, isSameName, wordsIn } from './search-text.ts';

test('words are runs of letters and digits', () => {
  expect(wordsIn('Say "Lantern": it\'s 24-hour, 東京!')).toEqual([
    ...['Say', 'Lantern', 'it', 's', '24', 'hour', '東京'],
  ]);
  expect(wordsIn('?! … "" *')).toEqual([]);
});

test('no word holds anything that means something to a search', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary' }), (text) => {
      for (const word of wordsIn(text)) expect(word).toMatch(/^[\p{L}\p{M}\p{N}\p{Co}]+$/u);
    }),
  );
});

test('case and diacritics are ignored, however they are written', () => {
  expect(foldWord('SHŌGUN')).toBe('shogun');
  expect(foldWord('Sho\u0304gun')).toBe('shogun');
});

test('names are the same if their words are', () => {
  expect(isSameName('Shōgun: Part 2', 'shogun part 2')).toBe(true);
  expect(isSameName('Dark', 'Dark Matter')).toBe(false);
  expect(isSameName('?', '!')).toBe(false);
});
