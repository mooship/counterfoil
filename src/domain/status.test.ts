import { expect, test } from 'vitest';
import { statusSchema } from './status.ts';
import { statusAfterViewing } from './viewing-status.ts';

test('knows exactly the five statuses', () => {
  expect(statusSchema.options).toEqual(['want', 'watching', 'watched', 'paused', 'dropped']);
});

test('a finished film becomes watched', () => {
  expect(statusAfterViewing({ kind: 'film', completed: true })).toBe('watched');
});

test('an unfinished film is being watched', () => {
  expect(statusAfterViewing({ kind: 'film', completed: false })).toBe('watching');
});

test('a finished season leaves the series being watched', () => {
  expect(statusAfterViewing({ kind: 'series', completed: true })).toBe('watching');
});

test.for(statusSchema.options)('the caller may say the title is now %s', (resultingStatus) => {
  expect(statusAfterViewing({ kind: 'series', completed: true, resultingStatus })).toBe(
    resultingStatus,
  );
});
