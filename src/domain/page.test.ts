import { expect, test } from 'vitest';
import { cursorText, pageInAddressSchema } from './page.ts';
import { listStubsSchema } from './stub-filter.ts';
import { tasteRulesInAddressSchema } from './taste-rule.ts';

const id = '01a2a558-f400-7001-8000-000000000000';

test('a page that ended at a day goes on from there in a body, and never in an address', () => {
  const cursor = { sortedBy: '2026-12-24', id };
  const after = cursorText(cursor) ?? '';

  expect(listStubsSchema.parse({ after }).after).toEqual(cursor);
  expect(pageInAddressSchema.safeParse({ after }).success).toBe(false);
});

test.for([null, 1_798_000_000_000])(
  'a page that ended at %j goes on from there, in a body and in an address',
  (sortedBy) => {
    const cursor = { sortedBy, id };
    const after = cursorText(cursor) ?? '';

    expect(listStubsSchema.parse({ after })).toEqual({ limit: 50, after: cursor });
    expect(pageInAddressSchema.parse({ after, limit: '10' })).toEqual({ limit: 10, after: cursor });
  },
);

test('the last page has no cursor', () => {
  expect(cursorText(null)).toBeNull();
});

test.for([
  { limit: '0' },
  { limit: '51' },
  { limit: '-1' },
  { limit: '1e2' },
  { limit: ['1', '2'] },
  { after: '' },
  { after: 'half a {' },
  { after: JSON.stringify({ sortedBy: 'x', id }) },
  { after: JSON.stringify({ sortedBy: null, id, more: 1 }) },
  { after: `${' '.repeat(200)}${JSON.stringify({ sortedBy: null, id })}` },
  { search: 'private' },
])('a page is refused with %j', (query) => {
  expect(pageInAddressSchema.safeParse(query).success).toBe(false);
});

test.for([
  { limit: 51 },
  { limit: '10' },
  { text: 'x'.repeat(201) },
  { statuses: [] },
  { statuses: Array(6).fill('want') },
  { minRating: 0 },
  { tag: 'x'.repeat(101) },
  { watchedFrom: '2026-02-30' },
  { colour: 1 },
])('a list of stubs is refused with %j', (filter) => {
  expect(listStubsSchema.safeParse(filter).success).toBe(false);
});

test('active taste rules are listed unless the others are asked for', () => {
  expect(tasteRulesInAddressSchema.parse({}).active).toBe(true);
  expect(tasteRulesInAddressSchema.parse({ active: 'false' }).active).toBe(false);
  expect(tasteRulesInAddressSchema.safeParse({ active: 'no' }).success).toBe(false);
});
