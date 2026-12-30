import { expect, test } from 'vitest';
import type { Reason } from '#domain/reasons.ts';
import { reasons } from '#domain/reasons.ts';
import { inOrder, kindsFor, listOfReasons, reasonKinds } from './reason-words.ts';

test('every reason of the domain has its words here, in its order and of its kind', () => {
  expect(Object.entries(reasonKinds)).toEqual(reasons.map(({ code, kind }) => [code, kind]));
});

test.for<[number | null, string[]]>([
  [null, []],
  [1, ['complaint']],
  [4, ['complaint']],
  [5, ['praise', 'complaint']],
  [7, ['praise', 'complaint']],
  [8, ['praise']],
  [10, ['praise']],
])('a rating of %s offers %j', ([rating, kinds]) => {
  expect(kindsFor(rating)).toEqual(kinds);
});

// A newer server may send one that this version of the app does not have.
const newer = 'from_a_newer_version' as Reason;

test('a code that is not known here is left out of what is shown', () => {
  expect(listOfReasons([newer, 'funny'])).toBe('Funny');
});

test('a code that is not known here is not lost from a set', () => {
  expect(inOrder([newer, 'funny', 'gripping'])).toEqual(['gripping', 'funny', newer]);
});
