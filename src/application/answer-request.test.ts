import { beforeEach, expect, test } from 'vitest';
import { refusalCodeSchema } from '#domain/item-reply.ts';
import type { RequestResult } from './answer-request.ts';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';
import { refusals } from './refusals.ts';

let library: ReturnType<typeof createTestLibrary>;
let titleId: string;

beforeEach(async () => {
  library = createTestLibrary();
  titleId = (await library.addTitle()).id;
});

const assistant = {
  actor: 'assistant',
  clientId: 'client-1',
  clientName: 'Example',
  begunAt: new Date(0),
  key: 'one',
} as const;
const repeatOf = (first: RequestResult) => ({ ...first, isRepeat: true });

test('a repeated request gives the first answer and writes nothing', async () => {
  const items = [{ titleId, rating: 8 }, { titleId }, { titleId: library.newId() }];
  const first = await library.log(items, assistant);
  expect(codesIn(first)).toEqual(['saved', 'already_logged', 'title_not_found']);
  library.wait(60);
  await library.update([{ titleId, rating: 3 }]);
  const before = await library.changes();

  expect(await library.log(items, assistant)).toEqual(repeatOf(first));
  expect(await library.changes()).toEqual(before);
});

test('a request that had nothing to write is repeated too', async () => {
  const update = [
    { titleId: library.newId(), rating: 8 },
    { titleId, rating: 8 },
  ];
  const first = await library.update(update, assistant);
  expect(codesIn(first)).toEqual(['title_not_found', 'status_needed']);
  await library.update([{ titleId, status: 'want' }]);

  expect(await library.update(update, assistant)).toEqual(repeatOf(first));
  expect((await library.entry(titleId))?.stub?.rating).toBeNull();
});

test('every use case repeats its answer', async () => {
  const { viewing } = acceptedIn(await library.log([{ titleId }]));
  const [change] = await library.changes();
  const requests = [
    () => library.remove({ viewingId: viewing?.id }, { ...assistant, key: 'remove' }),
    () => library.undo(change?.id ?? '', { ...assistant, key: 'undo' }),
    () => library.add({ kind: 'film', name: 'Lantern Bay' }, { ...assistant, key: 'add' }),
  ];

  for (const request of requests) {
    const first = await request();
    expect(await request()).toEqual(repeatOf(first));
  }
});

test('a repeated answer says that its write was undone since', async () => {
  const items = [{ titleId }];
  const first = acceptedIn(await library.log(items, assistant));
  const [change] = await library.changes();
  await library.undo(change?.id ?? '');

  const again = acceptedIn(await library.log(items, assistant));

  expect(again).toEqual({ ...first, wasUndone: true });
  expect((await library.entry(titleId))?.viewings).toEqual([]);
});

test('a key with another request is refused, whichever part differs', async () => {
  await library.log([{ titleId, rating: 8 }], assistant);
  const refused = { ok: false, code: 'key_reused' };

  expect(await library.log([{ titleId, rating: 7 }], assistant)).toEqual(refused);
  expect(await library.update([{ titleId, rating: 8 }], assistant)).toEqual(refused);
  expect((await library.entry(titleId))?.stub?.rating).toBe(8);
});

test('clearing a field and leaving it out are different requests', async () => {
  await library.update([{ titleId, status: 'want' }], assistant);

  const cleared = await library.update([{ titleId, status: 'want', rating: null }], assistant);

  expect(cleared).toEqual({ ok: false, code: 'key_reused' });
});

test('the order of the fields does not make another request', async () => {
  const first = await library.update([{ titleId, status: 'want', rating: 8 }], assistant);

  expect(await library.update([{ rating: 8, status: 'want', titleId }], assistant)).toEqual(
    repeatOf(first),
  );
});

test.for([
  ['two clients of the same name', { clientId: 'client-2' }],
  ['the owner and an assistant', { actor: 'owner' }],
] as const)('%s may use the same key', async ([_who, difference]) => {
  await library.update([{ titleId, status: 'want' }], assistant);

  const updated = await library.update([{ titleId, rating: 8 }], { ...assistant, ...difference });

  expect(codesIn(updated)).toEqual(['saved']);
});

test('each change names the client by its ID, which two of the same name do not share', async () => {
  await library.update([{ titleId, status: 'want' }], assistant);
  await library.update([{ titleId, rating: 8 }], { ...assistant, clientId: 'client-2' });
  await library.update([{ titleId, rating: 9 }], {
    actor: 'owner',
    clientId: null,
    clientName: null,
    begunAt: new Date(0),
  });

  expect((await library.changes()).slice(0, 3)).toMatchObject([
    { actor: 'owner', clientId: null, clientName: null },
    { actor: 'assistant', clientId: 'client-2', clientName: 'Example' },
    { actor: 'assistant', clientId: 'client-1', clientName: 'Example' },
  ]);
});

test('a client that changes its name keeps its keys', async () => {
  const first = await library.update([{ titleId, status: 'want' }], assistant);

  const renamed = { ...assistant, clientName: 'Example 2' };
  expect(await library.update([{ titleId, status: 'want' }], renamed)).toEqual(repeatOf(first));
});

test('a key lasts for 30 days', async () => {
  const items = [{ titleId, watchedOn: '2026-12-01', datePrecision: 'day' }];
  await library.log(items, assistant);
  const minutes = 30 * 24 * 60;

  library.wait(minutes - 1);
  expect(await library.log(items, assistant)).toMatchObject({ isRepeat: true });
  library.wait(1);
  expect(await library.log(items, assistant)).toMatchObject({ isRepeat: false });
});

test('the same request sent twice at once is done once', async () => {
  const items = [{ titleId, rating: 8 }];

  const [first, second] = await Promise.all([
    library.log(items, assistant),
    library.log(items, assistant),
  ]);

  expect(second).toEqual(repeatOf(first));
  expect((await library.entry(titleId))?.viewings).toHaveLength(1);
});

test('a request that lost a race is told the same when it is repeated', async () => {
  const { save } = library.ports.library;
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = save;
    await library.update([{ titleId, status: 'want' }]);
    return save(...writes);
  };
  const first = await library.log([{ titleId }], assistant);
  expect(refusedIn(first).code).toBe('conflict');

  expect(await library.log([{ titleId }], assistant)).toEqual(repeatOf(first));
  const another = await library.log([{ titleId }], { ...assistant, key: 'two' });
  expect(codesIn(another)).toEqual(['saved']);
});

test('each refusal has a sentence and a next step', () => {
  for (const code of refusalCodeSchema.options) {
    for (const text of Object.values(refusals[code])) expect(text).toMatch(/^[A-Z].+\.$/);
  }
});
