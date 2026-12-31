import { expect, test } from 'vitest';
import { addTitleSchema } from './add-title.ts';
import { deleteViewingSchema } from './delete-viewing.ts';
import { idempotencyKeySchema } from './idempotency-key.ts';
import { logViewingsSchema } from './log-viewings.ts';
import { undoChangeSchema } from './undo-change.ts';
import { updateStubsSchema } from './update-stubs.ts';

const titleId = '01a2a558-f400-7001-8000-000000000000';

test('a viewing needs only its title, and nothing is made up for the rest', () => {
  expect(logViewingsSchema.parse({ viewings: [{ titleId }] }).viewings).toEqual([
    {
      titleId,
      seasonNumber: null,
      watchedOn: null,
      datePrecision: 'unknown',
      rating: null,
      reaction: null,
      isRewatch: false,
    },
  ]);
});

test.for([
  { watchedOn: '2026-12-23' },
  { datePrecision: 'day' },
  { watchedOn: '2026-12-23', datePrecision: 'unknown' },
  { watchedOn: '2026-02-30', datePrecision: 'day' },
  { rating: 11 },
  { raiting: 8 },
  { titleId: 'Dark' },
])('a viewing is refused with %j', (fields) => {
  expect(logViewingsSchema.safeParse({ viewings: [{ titleId, ...fields }] }).success).toBe(false);
});

test('what is left out of an update stays apart from what is cleared', () => {
  const parse = (fields: object) =>
    updateStubsSchema.parse({ stubs: [{ titleId, ...fields }] }).stubs[0];

  expect(Object.keys(parse({ rating: null }) ?? {})).toEqual(['titleId', 'rating']);
  expect(parse({ rating: null, tags: null })).toEqual({ titleId, rating: null, tags: null });
  expect(parse({ tags: ['snug', 'cosy', 'snug'] })?.tags).toEqual(['cosy', 'snug']);
});

test.for([
  {},
  { seen: { id: titleId, version: 1 } },
  { rating: undefined },
  { status: null },
  { stars: 5 },
])('an update is refused with %j', (fields) => {
  expect(updateStubsSchema.safeParse({ stubs: [{ titleId, ...fields }] }).success).toBe(false);
});

test('a batch holds from one to 25 items', () => {
  const accepts = (count: number) =>
    logViewingsSchema.safeParse({ viewings: Array(count).fill({ titleId }) }).success &&
    updateStubsSchema.safeParse({ stubs: Array(count).fill({ titleId, rating: 1 }) }).success;

  expect([0, 1, 25, 26].map(accepts)).toEqual([false, true, true, false]);
});

test('a title has a limited number of names and genres, and a stub of tags', () => {
  const names = (count: number) => Array.from({ length: count }, (_, place) => `Name ${place}`);
  const title = (fields: object) =>
    addTitleSchema.safeParse({ kind: 'film', name: 'Lantern Bay', ...fields }).success;
  const tags = (count: number) =>
    updateStubsSchema.safeParse({ stubs: [{ titleId, tags: names(count) }] }).success;

  expect([title({ genres: names(20) }), title({ genres: names(21) })]).toEqual([true, false]);
  expect([100, 101].map((count) => title({ alternativeNames: names(count) }))).toEqual([
    true,
    false,
  ]);
  expect([20, 21].map(tags)).toEqual([true, false]);
});

test('a title added by hand cannot claim to come from a catalogue', () => {
  const title = { kind: 'film', name: 'Lantern Bay' };

  expect(addTitleSchema.safeParse(title).success).toBe(true);
  // The app's API takes this schema, and only the MCP tool takes a status.
  expect(addTitleSchema.safeParse({ ...title, status: 'want' }).success).toBe(false);
  expect(addTitleSchema.safeParse({ ...title, source: 'example' }).success).toBe(false);
  expect(addTitleSchema.safeParse({ ...title, externalIds: [] }).success).toBe(false);
});

test('a deletion and an undo name one thing, and nothing else', () => {
  expect(
    deleteViewingSchema.safeParse({ viewingId: titleId, seen: { id: titleId, version: 1 } })
      .success,
  ).toBe(true);
  expect(deleteViewingSchema.safeParse({ viewingId: titleId, all: true }).success).toBe(false);
  expect(undoChangeSchema.safeParse({ changeId: titleId }).success).toBe(true);
  expect(undoChangeSchema.safeParse({ changeId: 'the last one' }).success).toBe(false);
});

test('a key is kept as it was sent', () => {
  expect(idempotencyKeySchema.parse(' a ')).toBe(' a ');
  expect(idempotencyKeySchema.safeParse('').success).toBe(false);
  expect(idempotencyKeySchema.safeParse('a'.repeat(201)).success).toBe(false);
});
