import { expect, test } from 'vitest';
import { titleSizeFor } from './title-size.ts';

test.for([
  ['Silt', 'short'],
  ['The Lamp Room', 'short'],
  ['Nobody Took the Harbour', 'medium'],
  ['Unforgettableness', 'long'],
  ['Counterclock', 'medium'],
  ['The Extremely Long and Winding Account of a Lighthouse Keeper', 'long'],
  ['', 'short'],
] as const)('%j is %s', ([name, size]) => {
  expect(titleSizeFor(name)).toBe(size);
});
