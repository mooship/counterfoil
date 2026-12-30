import { expect, test } from 'vitest';
import { compareNames, letterOf, nameSortKey, sortedBy } from './stub-order.ts';

const titled = (name: string, originalLanguage: string | null = null) => ({
  name,
  originalLanguage,
});
const sorted = (names: string[], language: string | null = null) =>
  names
    .map((name) => titled(name, language))
    .toSorted(compareNames)
    .map(({ name }) => name);

test('names go from A to Z, ignoring case and accents', () => {
  expect(sorted(['zebra', 'Écho', 'echo 2', 'Ångström', 'apple', 'Øst', 'Nord'])).toEqual([
    'Ångström',
    'apple',
    'Écho',
    'echo 2',
    'Nord',
    'Øst',
    'zebra',
  ]);
});

test('names that start with anything else come after Z', () => {
  const names = ['1917', 'Zulu', '"Quoted"', 'Мир', '東京', 'Amber', '…and then'];

  expect(sorted(names).slice(0, 2)).toEqual(['Amber', 'Zulu']);
  for (const name of names.filter((each) => !/^[AZ]/.test(each))) {
    expect(letterOf(titled(name))).toBe('#');
  }
});

test('the letter of a name is the one that it is sorted under', () => {
  expect(['Écho', 'øst', 'İstanbul', 'Łódź'].map((name) => letterOf(titled(name)))).toEqual([
    'E',
    'O',
    'I',
    'L',
  ]);
});

test('what differs only in case and accents is the same to the order', () => {
  expect(nameSortKey(titled('ÉCHO'))).toBe(nameSortKey(titled('echo')));
  expect(nameSortKey(titled('МИР'))).toBe(nameSortKey(titled('мир')));
});

test('a stub is sorted by its newest date, or else its rating, in the order of latest', () => {
  const dated = { rating: 4, lastWatchedOn: '2024-05-06' };
  const undated = { rating: 4, lastWatchedOn: null };

  expect(sortedBy('latest', dated)).toBe('2024-05-06');
  expect(sortedBy('latest', undated)).toBe(4);
  expect(sortedBy('rating', dated)).toBe(4);
  expect(sortedBy('name', dated)).toBeNull();
});

test.for([null, 'en', 'ja', 'fr'])(
  'a leading The is ignored, with %s as the language',
  (language) => {
    for (const name of ['The Glass Orchard', 'THE Glass Orchard', 'the  glass orchard']) {
      expect(letterOf(titled(name, language))).toBe('G');
      expect(nameSortKey(titled(name, language))).toBe(nameSortKey(titled('Glass Orchard')));
    }
  },
);

test.for(['en', 'en-GB', 'English'])('A and An are ignored in a name of %s', (language) => {
  expect(letterOf(titled('A Quiet Harbour', language))).toBe('Q');
  expect(letterOf(titled('an Orchard', language))).toBe('O');
});

test.for([null, 'pt', 'fr', 'enm'])('A and An stay with %s as the language', (language) => {
  expect(letterOf(titled('A Casa', language))).toBe('A');
  expect(letterOf(titled('À bout de souffle', language))).toBe('A');
  expect(letterOf(titled('An Orchard', language))).toBe('A');
});

test('only a whole article with more of the name after it is ignored', () => {
  const letters = (names: string[]) => names.map((name) => letterOf(titled(name, 'en')));

  expect(letters(['Theory of Tides', 'Anthem', 'Thé Noir'])).toEqual(['T', 'A', 'T']);
  expect(letters(['The', 'A', 'An', 'The ...', 'A - ?!', 'The …'])).toEqual([
    'T',
    'A',
    'A',
    'T',
    'A',
    'T',
  ]);
});

test('what is left after an article follows the other rules', () => {
  expect(letterOf(titled('The Écho'))).toBe('E');
  expect(letterOf(titled('The 3 Rooms'))).toBe('#');
  expect(letterOf(titled('The "Quoted" One'))).toBe('#');
  expect(letterOf(titled('The 東京'))).toBe('#');
  expect(sorted(['The Zebra', 'Mole', 'A Bee'], 'en')).toEqual(['A Bee', 'Mole', 'The Zebra']);
});
