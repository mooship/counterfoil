import { expect, test } from 'vitest';
import { isPrepared, prepareStubs, searchStubs, unite } from './search-stubs.ts';

const stubbed = (
  id: string,
  name: string,
  over: { watched?: string | null; reaction?: string; tags?: string[]; rating?: number } = {},
) => ({
  title: {
    kind: 'film' as const,
    name,
    originalName: null,
    alternativeNames: [] as string[],
    genres: ['Drama'],
    originalLanguage: null,
  },
  stub: {
    id,
    status: 'watched' as const,
    rating: over.rating ?? null,
    reaction: over.reaction ?? null,
    reasons: [],
    tags: over.tags ?? [],
  },
  lastWatchedOn: over.watched ?? null,
});

const names = (found: { title: { name: string } }[]) => found.map(({ title }) => title.name);

test('finds names, reactions and tags, without minding accents or case', () => {
  const items = [
    stubbed('1', 'Shōgun'),
    stubbed('2', 'Silt', { reaction: 'A slow burn' }),
    stubbed('3', 'Vuurtoring', { tags: ['lighthouse'] }),
  ];

  expect(names(searchStubs(items, { text: 'shogun' }))).toEqual(['Shōgun']);
  expect(names(searchStubs(items, { text: 'SLOW bu' }))).toEqual(['Silt']);
  expect(names(searchStubs(items, { text: 'lightho' }))).toEqual(['Vuurtoring']);
});

test('keeps the order it was given, and filters too', () => {
  const items = [stubbed('2', 'Silt', { rating: 9 }), stubbed('1', 'Silver', { rating: 3 })];

  expect(names(searchStubs(items, { text: 'sil' }))).toEqual(['Silt', 'Silver']);
  expect(names(searchStubs(items, { text: 'sil', minRating: 5 }))).toEqual(['Silt']);
});

test('unites lists by stub, newest viewing first and then newest stub', () => {
  const one = stubbed('1', 'Older', { watched: '2024-01-01' });
  const two = stubbed('2', 'Newer', { watched: '2025-01-01' });
  const three = stubbed('3', 'Never, older stub');
  const four = stubbed('4', 'Never, newer stub');

  const found = unite([one, three], [two, one, four]);

  expect(names(found)).toEqual(['Newer', 'Older', 'Never, newer stub', 'Never, older stub']);
});

/** A generator that gives the same invented words every time. */
function invented(seed: number) {
  const parts = ['lam', 'po', 'vuur', 'ten', 'sil', 'har', 'bou', 'kri', 'ôs', 'mé', 'an', 'dor'];
  let state = seed;
  const word = () => {
    state = (state * 48271) % 2147483647;
    return `${parts[state % parts.length]}${parts[(state >> 8) % parts.length]}`;
  };
  return (count: number) => Array.from({ length: count }, word).join(' ');
}

const invent = (count: number) => {
  const words = invented(7);
  return Array.from({ length: count }, (_, index) =>
    stubbed(String(index), words(4), { reaction: words(30), tags: [words(1), words(1)] }),
  );
};

function millisecondsFor(work: () => void): number {
  const from = performance.now();
  work();
  return performance.now() - from;
}

// Time is asked for here, as that is the requirement: 2,000 titles searched as one types.
test('takes in a page and then searches 2,000 titles, each in under 50 milliseconds', () => {
  const library = invent(2000);
  prepareStubs(library.slice(0, 1950));

  const page = millisecondsFor(() => prepareStubs(library.slice(1950)));
  // The first search among them, which has nothing left to prepare.
  const searches = ['l', 'la', 'lam vu', 'ôs', 'nothing at all'].map((text) =>
    millisecondsFor(() => searchStubs(library, { text })),
  );

  expect(library.every(isPrepared)).toBe(true);
  expect(page).toBeLessThan(50);
  expect(Math.max(...searches)).toBeLessThan(50);
});

test('a stub that was missed is prepared when it is searched', () => {
  const missed = stubbed('1', 'Silt');

  expect(names(searchStubs([missed], { text: 'sil' }))).toEqual(['Silt']);
  expect(isPrepared(missed)).toBe(true);
});
