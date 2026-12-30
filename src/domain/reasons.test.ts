import { expect, test } from 'vitest';
import { reasons, reasonsSchema } from './reasons.ts';

test('are a set in the order of the list, however they were sent', () => {
  expect(reasonsSchema.parse(['propaganda', 'gripping', 'propaganda'])).toEqual([
    'gripping',
    'propaganda',
  ]);
});

test('are only those of the list', () => {
  expect(reasonsSchema.safeParse(['gripping', 'shiny']).success).toBe(false);
});

test('are each praise or a complaint', () => {
  const ofKind = (kind: string) => reasons.filter((each) => each.kind === kind).map((e) => e.code);
  expect(ofKind('praise')).toEqual([
    'great_characters',
    'gripping',
    'smart_ideas',
    'great_setting',
    'beautiful_visuals',
    'funny',
    'proper_ending',
  ]);
  expect(ofKind('complaint')).toEqual([
    'loose_plot',
    'too_slow',
    'weak_characters',
    'weak_ending',
    'propaganda',
  ]);
});
