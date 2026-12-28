import { beforeEach, expect, test } from 'vitest';
import { acceptedIn, createTestLibrary, owner } from './in-memory/use-cases.ts';

let example: ReturnType<typeof createTestLibrary>;
let titleId: string;

beforeEach(async () => {
  example = createTestLibrary();
  titleId = (await example.addTitle({ kind: 'series', name: 'Orchard Street' })).id;
});

const log = async (seasonNumber: number, values: object = {}) => {
  example.wait(60);
  return acceptedIn(await example.log([{ titleId, seasonNumber, ...values }], owner));
};
const update = async (values: object) => {
  example.wait(60);
  return acceptedIn(await example.update([{ titleId, ...values }], owner));
};
const marker = async () => (await example.entry(titleId))?.stub?.ratedAfterSeason;

test('is the latest finished season when a rating or thoughts are written', async () => {
  await log(1);
  expect(await marker()).toBeNull();

  await update({ rating: 8 });
  expect(await marker()).toBe(1);

  await log(2);
  await log(3, { completed: false });
  expect(await marker()).toBe(1);

  await update({ reaction: 'Grew on me' });
  expect(await marker()).toBe(2);
});

test('counts the viewings of the same write', async () => {
  await log(2);
  const changes = await example.log([{ titleId, seasonNumber: 3 }], owner);
  expect(acceptedIn(changes).stub?.ratedAfterSeason).toBeNull();
  await update({ rating: 8 });
  expect(await marker()).toBe(3);
});

test('does not move with a status, the same rating, or a viewing that changes or goes', async () => {
  await log(1);
  await update({ rating: 8 });
  const { viewing } = await log(2);

  await update({ status: 'paused', rating: 8, whereWatched: 'Home' });
  await example.edit({ viewingId: viewing?.id, rating: 3 }, owner);
  await example.remove({ viewingId: viewing?.id }, owner);

  expect(await marker()).toBe(1);
});

test('is forgotten once both are cleared', async () => {
  await log(1);
  await update({ rating: 8, reaction: 'Good' });

  await update({ rating: null });
  expect(await marker()).toBe(1);

  await update({ reaction: null });
  expect(await marker()).toBeNull();
});

test.for([
  ['rating', 'reaction'],
  ['reaction', 'rating'],
] as const)('stays when only the %s is cleared and the %s remains', async ([cleared]) => {
  await log(1);
  await update({ rating: 8, reaction: 'Good' });
  await log(2);

  await update({ [cleared]: null });

  expect(await marker()).toBe(1);
});

test('is put back by an undo', async () => {
  await log(1);
  await update({ rating: 8 });
  await log(2);
  const { writeId } = await update({ rating: 9 });
  expect(await marker()).toBe(2);

  await example.undoWrite(writeId, owner);

  expect(await marker()).toBe(1);
});

test('is not known for a film', async () => {
  const film = await example.addTitle();

  const made = await example.log([{ titleId: film.id, rating: 8 }], owner);

  expect(acceptedIn(made).stub).toMatchObject({ rating: 8, ratedAfterSeason: null });
});
