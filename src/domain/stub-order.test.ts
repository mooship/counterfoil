import { expect, test } from 'vitest';
import { compareNames, letterOf, nameSortKey, sortedBy } from './stub-order.ts';

const sorted = (names: string[]) => names.toSorted(compareNames);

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
    expect(letterOf(name)).toBe('#');
  }
});

test('the letter of a name is the one that it is sorted under', () => {
  expect([letterOf('Écho'), letterOf('øst'), letterOf('İstanbul'), letterOf('Łódź')]).toEqual([
    'E',
    'O',
    'I',
    'L',
  ]);
});

test('what differs only in case and accents is the same to the order', () => {
  expect(nameSortKey('ÉCHO')).toBe(nameSortKey('echo'));
  expect(nameSortKey('МИР')).toBe(nameSortKey('мир'));
});

test('a stub is sorted by its newest date, or else its rating, in the order of latest', () => {
  const dated = { rating: 4, lastWatchedOn: '2024-05-06' };
  const undated = { rating: 4, lastWatchedOn: null };

  expect(sortedBy('latest', dated)).toBe('2024-05-06');
  expect(sortedBy('latest', undated)).toBe(4);
  expect(sortedBy('rating', dated)).toBe(4);
  expect(sortedBy('name', dated)).toBeNull();
});
