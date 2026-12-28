import { describe, expect, test } from 'vitest';
import { hasAttributes, searchIndexOf, wordMatcher } from './stub-match.ts';

const index = searchIndexOf(['Shōgun', null, 'The Lamp Room', 'slow burn']);

describe('words', () => {
  test.for(['shogun', 'SHOGUN', 'lamp ro', 'room la', 'slow b', '  '])('"%s" is found', (text) => {
    expect(wordMatcher(text)(index)).toBe(true);
  });

  test.for(['lam room', 'hogun', 'lamps', '!!!'])('"%s" is not', (text) => {
    expect(wordMatcher(text)(index)).toBe(false);
  });

  test('no text at all finds everything', () => {
    expect(wordMatcher(undefined)(searchIndexOf([]))).toBe(true);
  });
});

describe('attributes', () => {
  const title = { kind: 'film' as const, genres: ['Drama'], originalLanguage: 'ja' };
  const stub = {
    status: 'watched' as const,
    rating: 8,
    reasons: ['funny' as const],
    tags: ['quiet'],
  };

  test.for([
    {},
    { statuses: ['watched' as const, 'want' as const] },
    { kind: 'film' as const },
    { minRating: 8, maxRating: 8 },
    { genre: 'Drama', tag: 'quiet', language: 'ja' },
    { reason: 'funny' as const },
  ])('%o fits', (filter) => {
    expect(hasAttributes(title, stub, filter)).toBe(true);
  });

  test.for([
    { statuses: ['want' as const] },
    { kind: 'series' as const },
    { minRating: 9 },
    { maxRating: 7 },
    { genre: 'Comedy' },
    { tag: 'loud' },
    { language: 'fr' },
    { reason: 'gripping' as const },
  ])('%o does not', (filter) => {
    expect(hasAttributes(title, stub, filter)).toBe(false);
  });

  test('a stub with no rating is outside every range', () => {
    expect(hasAttributes(title, { ...stub, rating: null }, { minRating: 1 })).toBe(false);
  });
});
