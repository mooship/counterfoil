import { expect, test } from 'vitest';
import { reasons } from '#domain/reasons.ts';
import { kindsFor, reasonKinds } from './reason-words.ts';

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
