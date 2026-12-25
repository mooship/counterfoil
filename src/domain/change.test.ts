import { expect, test } from 'vitest';
import { changeSchema, recordIdOf } from './change.ts';

const id = '01a2a558-f400-7001-8000-000000000000';
const otherId = '01a2a558-f400-7002-8000-000000000000';
const at = new Date('2026-12-24T10:00:00Z');
const rule = {
  id,
  kind: 'avoid',
  text: 'no talking animals',
  active: true,
  createdAt: at,
  updatedAt: at,
};
const change = {
  id: otherId,
  actor: 'owner',
  clientId: null,
  clientName: null,
  operation: 'create',
  entity: 'taste_rule',
  before: null,
  after: rule,
  createdAt: at,
};

test('a change reads the same after a journey through JSON', () => {
  const read = changeSchema.parse(JSON.parse(JSON.stringify(change)));

  expect(read).toEqual(change);
  expect(recordIdOf(read)).toBe(id);
});

test.for(['session', 'passkey', 'auth_challenge', 'idempotency_key'])(
  'a %s is never recorded',
  (entity) => {
    expect(changeSchema.safeParse({ ...change, entity }).success).toBe(false);
  },
);

test('a change is to one record', () => {
  const accepts = (values: object) => changeSchema.safeParse({ ...change, ...values }).success;

  expect(accepts({ before: rule })).toBe(true);
  expect(accepts({ before: rule, after: null })).toBe(true);
  expect(accepts({ before: { ...rule, id: otherId } })).toBe(false);
  expect(accepts({ after: null })).toBe(false);
  expect(() => recordIdOf({ before: null, after: null })).toThrow();
});
