import { expect, test } from 'vitest';
import { acceptedIn, createTestLibrary } from './in-memory/use-cases.ts';
import { listChanges } from './list-changes.ts';

test('names the title of every kind of change, even of one that has gone', async () => {
  const { ports, add, log, suggest, rule, undoWrite } = createTestLibrary();
  const names = async () =>
    (await listChanges(ports, { limit: 50 })).items.map(({ entity, title }) => [
      entity,
      title?.name,
    ]);

  const added = acceptedIn(await add({ kind: 'film', name: 'Lantern Bay' }));
  const titleId = added.title?.id;
  const logged = acceptedIn(await log([{ titleId }]));
  await rule({ kind: 'avoid', text: 'no prequels' });
  expect((await names()).toSorted()).toEqual([
    ['stub', 'Lantern Bay'],
    ['taste_rule', undefined],
    ['title', 'Lantern Bay'],
    ['viewing', 'Lantern Bay'],
  ]);

  await undoWrite(logged.writeId);
  await undoWrite(added.writeId);
  const other = acceptedIn(await add({ kind: 'film', name: 'Silt' }));
  await suggest([{ titleId: other.title?.id, reason: 'It is short.' }]);

  const all = await names();
  expect(all.slice(0, 2)).toEqual([
    ['suggestion', 'Silt'],
    ['title', 'Silt'],
  ]);
  expect(new Set(all.slice(2).map(([, name]) => name))).toEqual(
    new Set(['Lantern Bay', undefined]),
  );
  const { items } = await listChanges(ports, { limit: 1 });
  expect(items[0]?.title).toEqual({
    titleId: other.title?.id,
    kind: 'film',
    name: 'Silt',
    year: null,
  });
});

test('asks for no titles when there are no changes', async () => {
  const changeLog = {
    listChanges: async () => ({ items: [], next: null }),
    findTitlesOf: () => Promise.reject(new Error('It was asked')),
  };

  expect(await listChanges({ changeLog }, { limit: 50 })).toEqual({ items: [], next: null });
});
