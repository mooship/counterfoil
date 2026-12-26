import { expect, test } from 'vitest';
import { idSchema } from '#domain/record.ts';
import { type About, type Change, type Made, stateOf } from './change.ts';
import { changeOf, renewed } from './make-change.ts';
import { knowing, nextOf, settled, without } from './queue-order.ts';

const lamp: About = {
  titleId: 'lamp',
  name: 'The Lamp Room',
  kind: 'film',
  year: 2011,
  endYear: null,
};
const none = new Set<string>();
const tried = (change: Change, triedAt = Date.now()): Change => ({ ...change, triedAt });
const refused = (change: Change, code = 'conflict'): Change => ({
  ...change,
  refusal: { code, message: '' },
});

const adding = () => changeOf('add', { ...lamp, titleId: '' }, { kind: 'film', name: 'Lamp' });
const logging = (titleId = 'lamp', about = lamp) =>
  changeOf('log', { ...about, titleId }, { viewings: [{ titleId }] });
const editing = (viewingId: string, seen = { id: 'stub', version: 3 }) =>
  changeOf('edit', lamp, { viewingId, seen, rating: 9 });

const made = (over: Partial<Made> = {}): Made => ({
  of: 'lamp',
  writeId: 'write',
  isSaved: true,
  stub: { id: 'stub', version: 4 },
  ...over,
});

test('a change has a UUIDv7, which is its key from before it is first sent', () => {
  const change = logging();

  expect(idSchema.safeParse(change.id).success).toBe(true);
  expect(change.key).toBe(change.id);
  expect(change.triedAt).toBeNull();
  expect(renewed(tried(change), 'new')).toMatchObject({ id: change.id, triedAt: null });
  expect(renewed(change, 'new').key).toBe('new');
});

test('what was made of a title offline is named in what was done to it since', () => {
  const title = adding();
  const viewing = logging(title.id);

  const [after] = settled([title, viewing], title.id, made({ of: title.id, titleId: 'real' }));

  expect(after).toMatchObject({
    id: viewing.id,
    key: viewing.key,
    about: { titleId: 'real' },
    body: { viewings: [{ titleId: 'real' }] },
  });
});

test('a correction of a viewing that was still to be logged follows it', () => {
  const log = logging();
  const edit = editing(log.id, { id: log.id, version: 0 });

  const [after] = settled([log, edit], log.id, made({ viewingId: 'viewing' }));

  expect(after?.body).toEqual({
    viewingId: 'viewing',
    seen: { id: 'stub', version: 4 },
    rating: 9,
  });
});

test('a second correction expects what the first one made', () => {
  const [one, two] = [editing('viewing'), editing('viewing')];
  const [after] = settled([one, two], one.id, made());
  expect(after?.body).toMatchObject({ seen: { id: 'stub', version: 4 } });
});

test('a change made elsewhere in between is not taken for one of our own', () => {
  const [one, two] = [logging(), editing('viewing')];
  // Two versions on: somebody else wrote as well.
  const [after] = settled([one, two], one.id, made({ stub: { id: 'stub', version: 5 } }));
  expect(after?.body).toMatchObject({ seen: { id: 'stub', version: 3 } });
  // And a change that wrote nothing says nothing of who did.
  const [same] = settled([one, two], one.id, made({ isSaved: false }));
  expect(same?.body).toMatchObject({ seen: { id: 'stub', version: 3 } });
});

test('what was sent before is never changed, or its key would no longer fit it', () => {
  const log = logging();
  const edit = tried(editing(log.id));
  expect(knowing(edit, log.id, made({ viewingId: 'viewing' }))).toBe(edit);
});

test('having seen no stub becomes having seen the one made here, and no other', () => {
  const log = logging();
  const want = changeOf('want', lamp, {
    stubs: [{ titleId: 'lamp', status: 'want', seen: null }],
  });
  const seen = (version: number) =>
    settled([log, want], log.id, made({ stub: { id: 'stub', version } }))[0]?.body;

  expect(seen(1)).toMatchObject({ stubs: [{ seen: { id: 'stub', version: 1 } }] });
  expect(seen(2)).toMatchObject({ stubs: [{ seen: null }] });
});

test('an undo is told the write, and goes if there was none', () => {
  const log = tried(logging());
  const undo = changeOf('undo', lamp, { writeId: log.id });

  expect(settled([log, undo], log.id, made())[0]?.body).toEqual({ writeId: 'write' });
  expect(settled([log, undo], log.id, made({ writeId: null }))).toEqual([]);
});

test('taking a change out takes what relies on it, and nothing else', () => {
  const title = adding();
  const viewing = logging(title.id);
  const edit = { ...editing(viewing.id), about: viewing.about };
  const other = logging();

  expect(without([title, viewing, edit, other], title.id)).toEqual([other]);
  expect(without([title, viewing, edit, other], viewing.id)).toEqual([title, other]);
});

test('changes to one title are sent in order, and those to others pass them by', () => {
  const [one, two] = [logging(), logging()];
  const other = logging('other', { ...lamp, titleId: 'other' });

  expect(nextOf([one, two, other], none)).toBe(one);
  // The first could not be decided this time, so the second must wait for it.
  expect(nextOf([one, two, other], new Set([one.id]))).toBe(other);
});

test('what was refused holds up only what relies on it', () => {
  const log = refused(logging());
  const edit = editing(log.id);
  const second = logging();

  expect(nextOf([log, edit, second], none)).toBeUndefined();
  expect(nextOf([log, second], none)).toBe(second);
});

test('what was tried too long ago is not sent by itself, and what never was still is', () => {
  const day = 24 * 60 * 60 * 1000;
  const long = Date.now() - 60 * day;

  expect(stateOf({ ...logging(), madeAt: long })).toBe('waiting');
  expect(stateOf(tried(logging(), Date.now() - 28 * day))).toBe('waiting');
  expect(stateOf(tried(logging(), long))).toBe('expired');
  expect(nextOf([tried(logging(), long)], none)).toBeUndefined();
});

test('what a newer build made is left as it is, and not sent', () => {
  const log = logging();
  const newer = { ...editing(log.id), form: 2 };

  expect(stateOf(newer)).toBe('unknown');
  expect(nextOf([newer], none)).toBeUndefined();
  expect(settled([log, newer], log.id, made())).toEqual([newer]);
});

test('a clock that was wrong does not make a key last for ever', () => {
  const day = 24 * 60 * 60 * 1000;

  expect(stateOf(tried(logging(), Date.now() + day / 2))).toBe('waiting');
  expect(stateOf(tried(logging(), Date.now() + 2 * day))).toBe('expired');
});
