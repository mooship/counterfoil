import { beforeEach, expect, test } from 'vitest';
import { acceptedIn, codesIn, createTestLibrary, owner, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

async function logOne() {
  const { id: titleId } = await library.addTitle();
  const { viewing, stub } = acceptedIn(await library.log([{ titleId, rating: 8 }]));
  if (!viewing || !stub) throw new Error('Nothing was logged');
  return { titleId, viewing, stub };
}

test('a viewing is deleted, and what the stub says stays', async () => {
  const { titleId, viewing, stub } = await logOne();

  const deleted = acceptedIn(
    await library.remove({ viewingId: viewing.id, seen: { id: stub.id, version: 1 } }),
  );

  expect(deleted.stub).toEqual({ ...stub, version: 2 });
  expect(await library.entry(titleId)).toMatchObject({ stub: deleted.stub, viewings: [] });
  const changes = await library.changes();
  expect(changes.find(({ after }) => after === null)).toMatchObject({
    operation: 'delete_viewing',
    before: viewing,
  });
});

test('a viewing that is not there is refused', async () => {
  const { viewing } = await logOne();
  await library.remove({ viewingId: viewing.id });

  expect(codesIn(await library.remove({ viewingId: viewing.id }))).toEqual(['viewing_not_found']);
});

test('a stale version is refused with the current stub', async () => {
  const { titleId, viewing, stub: old } = await logOne();
  const { stub } = acceptedIn(await library.update([{ titleId, rating: 3 }], owner));

  const refused = refusedIn(
    await library.remove({ viewingId: viewing.id, seen: { id: old.id, version: 1 } }),
  );

  expect(refused).toMatchObject({ code: 'conflict', current: [{ record: stub }] });
  expect((await library.entry(titleId))?.viewings).toHaveLength(1);
});
