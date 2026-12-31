import { expect, test } from 'vitest';
import { misfits, type Schema } from './fits-older.ts';

const change = (fields: Record<string, Schema>, rest: Schema = {}): Schema => ({
  type: 'object',
  properties: fields,
  required: Object.keys(fields),
  ...rest,
});
const actor = (...names: string[]): Schema => ({ type: 'string', enum: names });
const older = change({
  actor: actor('owner', 'assistant'),
  note: { type: 'string', maxLength: 5 },
});

test('the same, and what only narrows it, fits', () => {
  expect(misfits(older, older)).toEqual([]);
  const narrower = change({ actor: actor('owner'), note: { type: 'string', maxLength: 4 } });
  expect(misfits(narrower, older)).toEqual([]);
});

test('a value that was not listed does not fit, as with the actor of #192', () => {
  const now = change({
    actor: actor('owner', 'assistant', 'counterfoil'),
    note: { type: 'string', maxLength: 5 },
  });
  expect(misfits(now, older)).toEqual(['answer.actor: can be ["counterfoil"]']);
});

test.for<[string, Schema, string]>([
  ['a null', { type: ['string', 'null'], maxLength: 5 }, 'answer.note: can be null'],
  ['another type', { type: 'number' }, 'answer.note: can be number'],
  ['a longer text', { type: 'string', maxLength: 6 }, 'answer.note: maxLength is higher'],
  ['no limit', { type: 'string' }, 'answer.note: maxLength is higher'],
  [
    'one choice of two',
    { anyOf: [{ type: 'string', maxLength: 5 }, { type: 'null' }] },
    'answer.note: can be null',
  ],
])('%s where there was none does not fit', ([, note, said]) => {
  expect(misfits(change({ actor: actor('owner'), note }), older)).toEqual([said]);
});

test('a field that can be left out does not fit', () => {
  expect(misfits({ ...older, required: ['actor'] }, older)).toEqual([
    'answer.note: can be left out',
  ]);
});

test('a new field fits, but not where no others were allowed', () => {
  const now = change({ ...older.properties, more: { type: 'string' } });
  expect(misfits(now, older)).toEqual([]);
  const strict = { additionalProperties: false };
  expect(misfits({ ...now, ...strict }, { ...older, ...strict })).toEqual([
    'answer.more: is new, and no others were allowed',
  ]);
});

test('fields without a name fit only as far as the older schema allowed them', () => {
  const others = (additionalProperties?: boolean | Schema): Schema =>
    additionalProperties === undefined
      ? { type: 'object' }
      : { type: 'object', additionalProperties };
  expect(misfits(others(false), others(false))).toEqual([]);
  expect(misfits(others(), others(false))).toEqual(['answer: can have other fields']);
  expect(misfits(others({}), others(false))).toEqual(['answer: can have other fields']);
  expect(misfits(others({ type: 'null' }), others({ type: 'string' }))).toEqual([
    'answer.*: can be null',
  ]);
});

test('values that are listed are held to the older limits', () => {
  expect(misfits({ type: 'string', const: 'abcdef' }, { type: 'string', maxLength: 5 })).toEqual([
    'answer: "abcdef" is past maxLength',
  ]);
  expect(misfits({ type: 'number', enum: [5, 50] }, { type: 'number', maximum: 10 })).toEqual([
    'answer: 50 is past maximum',
  ]);
  expect(misfits({ type: 'number', enum: [5] }, { type: 'number', minimum: 5 })).toEqual([]);
});

test('lists are looked into, and a choice fits if one of the older ones takes it', () => {
  const list = (items: Schema): Schema => ({ type: 'array', items });
  expect(misfits(list(actor('a', 'b')), list(actor('a')))).toEqual(['answer[]: can be ["b"]']);
  expect(misfits({ type: 'integer' }, { anyOf: [{ type: 'null' }, { type: 'number' }] })).toEqual(
    [],
  );
});

test('a keyword that this does not know is said, and not passed over', () => {
  expect(misfits({ type: 'string', pattern: 'a' } as Schema, { type: 'string' })).toEqual([
    'answer: this check does not know pattern',
  ]);
});
