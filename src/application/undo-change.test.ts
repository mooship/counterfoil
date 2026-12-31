import { beforeEach, expect, test } from 'vitest';
import type { Change } from '#domain/change.ts';
import type { Title } from '#domain/title.ts';
import { acceptedIn, codesIn, createTestLibrary, owner, refusedIn } from './in-memory/use-cases.ts';
import { undoChange } from './undo-change.ts';

let library: ReturnType<typeof createTestLibrary>;
let title: Title;
let titleId: string;

beforeEach(async () => {
  library = createTestLibrary();
  title = await library.addTitle();
  titleId = title.id;
  library.wait(1);
});

/** The ID of any change of the last write. */
async function lastChange(): Promise<string> {
  const [change] = await library.changes();
  if (!change) throw new Error('There is no change');
  library.wait(1);
  return change.id;
}

/** Writes what no use case does yet, but others will. */
async function save(...pairs: Pick<Change, 'entity' | 'before' | 'after'>[]) {
  const details = { actor: 'owner', clientId: null, clientName: null, operation: 'example' };
  const createdAt = library.ports.now();
  const changes = pairs.map(
    (pair) => ({ id: library.newId(), ...details, createdAt, ...pair }) as Change,
  );
  const saved = await library.ports.library.save([{ changes }]);
  expect(saved).toMatchObject({ results: [{ saved: true }] });
  return lastChange();
}

const made = () => ({
  id: library.newId(),
  createdAt: library.ports.now(),
  updatedAt: library.ports.now(),
});

test('a write is undone by its own ID too, and an ID that no write has is refused', async () => {
  const before = await library.entry(titleId);
  const { writeId } = acceptedIn(await library.log([{ titleId, rating: 8 }]));

  expect(codesIn(await library.undoWrite(writeId))).toEqual(['saved']);

  expect(await library.entry(titleId)).toEqual(before);
  expect(codesIn(await library.undoWrite(writeId))).toEqual(['already_undone']);
  expect(codesIn(await library.undoWrite(titleId))).toEqual(['change_not_found']);
});

test('one change undoes all that was written with it, and is recorded itself', async () => {
  await library.update([{ titleId, status: 'want', tags: ['cosy'] }]);
  const before = await library.entry(titleId);
  library.wait(1);
  await library.log([
    { titleId, watchedOn: '2020-01-01', datePrecision: 'day', rating: 8 },
    { titleId, watchedOn: '2021-01-01', datePrecision: 'day' },
  ]);
  const id = await lastChange();

  const undone = acceptedIn(await library.undo(id, owner));

  expect(await library.entry(titleId)).toEqual({
    ...before,
    stub: { ...before?.stub, version: 3 },
  });
  const changes = await library.changes();
  const own = changes.filter(({ writeId }) => writeId === undone.writeId);
  expect(own).toHaveLength(3);
  for (const change of own) {
    expect(change).toMatchObject({ actor: 'owner', clientName: null, operation: 'undo_change' });
  }
  expect(changes.filter(({ undoneAt }) => undoneAt)).toHaveLength(3);
});

test('an undo can be undone, over and over', async () => {
  await library.log([{ titleId, rating: 8 }]);
  const logged = await library.entry(titleId);

  let last = await lastChange();
  for (const _round of [1, 2]) {
    expect(codesIn(await library.undo(last))).toEqual(['saved']);
    expect(await library.entry(titleId)).toMatchObject({ stub: null, viewings: [] });
    expect(codesIn(await library.undo(await lastChange()))).toEqual(['saved']);
    expect(await library.entry(titleId)).toEqual(logged);
    last = await lastChange();
  }
});

test('a deleted viewing comes back after its stub in the record of changes', async () => {
  const { viewing } = acceptedIn(await library.log([{ titleId }]));
  library.wait(1);
  await library.remove({ viewingId: viewing?.id });
  await library.undo(await lastChange());

  expect((await library.entry(titleId))?.viewings).toEqual([viewing]);
  const [last, first] = await library.changes();
  expect([first?.entity, last?.entity]).toEqual(['stub', 'viewing']);
});

test('what was undone is not undone again', async () => {
  await library.log([{ titleId }]);
  const id = await lastChange();
  await library.undo(id);

  const refused = refusedIn(await library.undo(id));

  expect(refused).toMatchObject({ code: 'already_undone', blockedBy: null });
});

test('what was undone and brought back is undone through the change that brought it back', async () => {
  await library.log([{ titleId }]);
  const id = await lastChange();
  await library.undo(id);
  await library.undo(await lastChange());
  const redone = (await library.changes()).filter(({ undoneAt }) => !undoneAt);

  const { code, blockedBy } = refusedIn(await library.undo(id));

  expect(code).toBe('already_undone');
  expect(redone.map((change) => change.id)).toContain(blockedBy?.changeId);
  expect(codesIn(await library.undo(blockedBy?.changeId ?? ''))).toEqual(['saved']);
  expect((await library.entry(titleId))?.stub).toBeNull();
});

test('of two undos at once, one is done and the other refused', async () => {
  await library.update([{ titleId, status: 'want' }]);
  const id = await lastChange();
  const { save: saveNow } = library.ports.library;
  let other: string[] = [];
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = saveNow;
    other = codesIn(await library.undo(id));
    return saveNow(...writes);
  };

  expect(codesIn(await library.undo(id))).toEqual(['conflict']);
  expect(other).toEqual(['saved']);
  expect((await library.entry(titleId))?.stub).toBeNull();
});

test('a change that is not there is refused', async () => {
  expect(codesIn(await library.undo(library.newId()))).toEqual(['change_not_found']);
});

test('a change to a stub that has changed since is refused, and names the newer one', async () => {
  await library.update([{ titleId, status: 'want' }]);
  const first = await lastChange();
  await library.update([{ titleId, rating: 7 }]);
  const second = await lastChange();
  await library.update([{ titleId, rating: 9 }], owner);
  const third = await lastChange();
  const stub = async () => (await library.entry(titleId))?.stub;

  const refused = refusedIn(await library.undo(first));
  expect(refused).toMatchObject({
    code: 'newer_change',
    current: [{ entity: 'stub', record: await stub() }],
    blockedBy: { changeId: third, operation: 'update_stubs' },
  });

  // Each one named can be undone, and leads to the next.
  await library.undo(third);
  library.wait(1);
  expect(refusedIn(await library.undo(first)).blockedBy?.changeId).toBe(second);
  await library.undo(second);
  expect(await stub()).toMatchObject({ rating: null });
  expect(codesIn(await library.undo(first))).toEqual(['saved']);
  expect(await stub()).toBeNull();
});

test('a refusal does not name a change older than the one to undo, however it looks now', async () => {
  await library.update([{ titleId, status: 'want' }]);
  await library.update([{ titleId, rating: 7 }]);
  const rated = await lastChange();
  await library.update([{ titleId, rating: 9 }], owner);
  const changed = await lastChange();
  await library.undo(changed);
  const changeGone = await lastChange();
  await library.undo(rated);
  const ratingGone = await lastChange();

  // The stub is now as when the title joined, and that would take it from the library.
  const refused = refusedIn(await library.undo(changeGone));

  expect(refused.blockedBy?.changeId).toBe(ratingGone);
  expect(codesIn(await library.undo(ratingGone))).toEqual(['saved']);
  expect(codesIn(await library.undo(changeGone))).toEqual(['saved']);
});

test('a new title is not taken away while something hangs on it', async () => {
  const id = await lastChange();
  await library.log([{ titleId }]);
  const logged = await lastChange();
  const { stub } = (await library.entry(titleId)) ?? {};

  const refused = refusedIn(await library.undo(id));

  expect(refused.code).toBe('newer_change');
  expect(refused.current).toContainEqual({ entity: 'stub', record: stub });
  const changes = await library.changes();
  const write = (changeId: string | undefined) =>
    changes.find((change) => change.id === changeId)?.writeId;
  expect(write(refused.blockedBy?.changeId)).toBe(write(logged));

  await library.undo(logged);
  expect(codesIn(await library.undo(id))).toEqual(['saved']);
  expect(await library.entry(titleId)).toBeNull();
});

test('a stub does not go while it has a viewing that is newer, even by no time at all', async () => {
  const { stub } = acceptedIn(await library.log([{ titleId, rating: 8 }]));
  const [first] = await library.changes();
  await library.log([{ titleId, isRewatch: true }]);
  // The clock stood still, so nothing in the stub shows that it was written to.
  expect((await library.entry(titleId))?.stub).toEqual({ ...stub, version: 2 });

  const refused = refusedIn(await library.undo(first?.id ?? ''));

  expect(refused).toMatchObject({ code: 'newer_change', current: [{ entity: 'viewing' }] });
});

test('a refused undo shows a few of the viewings in the way, and the stub first', async () => {
  const { stub } = acceptedIn(await library.log([{ titleId, rating: 8 }]));
  const id = await lastChange();
  const days = Array.from({ length: 20 }, (_, day) => `2025-01-${10 + day}`);
  await library.log(days.map((watchedOn) => ({ titleId, watchedOn, datePrecision: 'day' })));

  const { current } = refusedIn(await library.undo(id));

  expect(current).toHaveLength(10);
  expect(current[0]).toMatchObject({ entity: 'stub', record: { id: stub?.id, version: 2 } });
});

test('a stub does not come back beside a newer one', async () => {
  await library.update([{ titleId, status: 'want' }]);
  await library.undo(await lastChange());
  const undo = await lastChange();
  await library.update([{ titleId, status: 'watched' }]);
  const newer = await lastChange();

  expect(refusedIn(await library.undo(undo))).toMatchObject({
    code: 'newer_change',
    current: [{ entity: 'stub', record: { status: 'watched' } }],
    blockedBy: { changeId: newer },
  });
});

test('a stub does not come back without its title', async () => {
  const added = await lastChange();
  await library.update([{ titleId, status: 'want' }]);
  await library.undo(await lastChange());
  const undo = await lastChange();
  await library.undo(added);
  const deleted = await lastChange();

  expect(refusedIn(await library.undo(undo))).toMatchObject({
    code: 'newer_change',
    current: [],
    blockedBy: { changeId: deleted, operation: 'undo_change' },
  });
});

test('a corrected kind goes back with its viewings, unless a newer one needs it', async () => {
  const { stub, viewing } = acceptedIn(await library.log([{ titleId }]));
  if (!stub || !viewing) throw new Error('Nothing was logged');
  const before = await library.entry(titleId);
  library.wait(1);
  const corrected = await save(
    { entity: 'title', before: title, after: { ...title, kind: 'series' } },
    { entity: 'stub', before: stub, after: { ...stub, version: 2 } },
    { entity: 'viewing', before: viewing, after: { ...viewing, seasonNumber: 1 } },
  );
  await library.log([{ titleId, seasonNumber: 2 }]);
  const logged = await lastChange();

  expect(codesIn(await library.undo(corrected))).toEqual(['newer_change']);
  await library.undo(logged);
  expect(codesIn(await library.undo(corrected))).toEqual(['saved']);
  expect(await library.entry(titleId)).toEqual({ ...before, stub: { ...stub, version: 5 } });
});

test('a kind does not go back, nor a viewing come back, if the two would not fit', async () => {
  const { viewing } = acceptedIn(await library.log([{ titleId }]));
  library.wait(1);
  await library.remove({ viewingId: viewing?.id });
  const deleted = await lastChange();
  const series = { ...title, kind: 'series' } as const;
  const corrected = await save({ entity: 'title', before: title, after: series });

  expect(refusedIn(await library.undo(deleted))).toMatchObject({
    code: 'newer_change',
    current: [{ entity: 'title', record: series }],
    blockedBy: { changeId: corrected },
  });

  await library.log([{ titleId, seasonNumber: 1 }]);
  expect(refusedIn(await library.undo(corrected))).toMatchObject({
    code: 'newer_change',
    current: [{ entity: 'viewing', record: { seasonNumber: 1 } }],
  });
});

test('suggestions and taste rules are undone too', async () => {
  const rule = { ...made(), kind: 'avoid', text: 'no talking animals', active: true } as const;
  const reason = 'You liked slow films';
  const outcome = { outcome: 'open', outcomeReason: null } as const;
  const suggestion = { ...made(), titleId, reason, ...outcome };
  await save({ entity: 'taste_rule', before: null, after: rule });
  const stopped = await save({
    entity: 'taste_rule',
    before: rule,
    after: { ...rule, active: false },
  });
  const added = (await library.changes()).find(({ operation }) => operation === 'add_title');
  const suggested = await save({ entity: 'suggestion', before: null, after: suggestion });

  await library.undo(stopped);
  expect(await library.ports.taste.findTasteRule(rule.id)).toEqual(rule);
  expect(refusedIn(await library.undo(added?.id ?? ''))).toMatchObject({
    current: [{ entity: 'suggestion', record: suggestion }],
    blockedBy: { changeId: suggested },
  });
  await library.undo(suggested);
  expect((await library.entry(titleId))?.suggestions).toEqual([]);
});

test('a taste rule that was deleted since is refused', async () => {
  const rule = { ...made(), kind: 'avoid', text: 'no talking animals', active: true } as const;
  const added = await save({ entity: 'taste_rule', before: null, after: rule });
  const deleted = await save({ entity: 'taste_rule', before: rule, after: null });

  expect(refusedIn(await library.undo(added))).toMatchObject({
    code: 'newer_change',
    current: [],
    blockedBy: { changeId: deleted },
  });
});

test('a change from before writes had an ID is undone alone', async () => {
  await library.update([{ titleId, status: 'want' }]);
  const id = await lastChange();
  const { changeLog } = library.ports;
  const change = await changeLog.findChange(id);
  const old = change && { ...change, writeId: null };

  const undone = await undoChange(
    { ...library.ports, changeLog: { ...changeLog, findChange: async () => old } },
    { changeId: id },
    { actor: 'owner', clientId: null, clientName: null, begunAt: new Date(0) },
  );

  expect(codesIn(undone)).toEqual(['saved']);
  expect((await library.entry(titleId))?.stub).toBeNull();
});

test('an unrecorded change in the way is refused all the same', async () => {
  await library.update([{ titleId, status: 'want' }]);
  const id = await lastChange();
  await library.update([{ titleId, rating: 3 }]);
  const { changeLog } = library.ports;
  const listChanges = async () => ({ items: [], next: null });

  const refused = await undoChange(
    { ...library.ports, changeLog: { ...changeLog, listChanges } },
    { changeId: id },
    { actor: 'owner', clientId: null, clientName: null, begunAt: new Date(0) },
  );

  expect(refusedIn(refused)).toMatchObject({ code: 'newer_change', blockedBy: null });
});
