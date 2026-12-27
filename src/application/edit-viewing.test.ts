import { beforeEach, expect, test } from 'vitest';
import { acceptedIn, codesIn, createTestLibrary, owner, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

async function logOne(viewing: object = {}, title: object = {}) {
  const { id: titleId } = await library.addTitle(title);
  const logged = acceptedIn(await library.log([{ titleId, rating: 8, ...viewing }]));
  if (!logged.viewing || !logged.stub) throw new Error('Nothing was logged');
  return { titleId, viewing: logged.viewing, stub: logged.stub };
}

test('changes what is sent and leaves the rest', async () => {
  const { titleId, viewing, stub } = await logOne({ reaction: 'Slow.' });

  const edited = acceptedIn(
    await library.edit({
      viewingId: viewing.id,
      seen: { id: stub.id, version: stub.version },
      watchedOn: '2026-12-23',
      datePrecision: 'day',
      reaction: null,
    }),
  );

  expect(edited.outcome).toBe('saved');
  expect(edited.viewing).toMatchObject({
    watchedOn: '2026-12-23',
    datePrecision: 'day',
    reaction: null,
    rating: 8,
  });
  expect(edited.stub?.version).toBe(stub.version + 1);
  const [newest] = (await library.changes()).filter(({ entity }) => entity === 'viewing');
  expect(newest).toMatchObject({ operation: 'edit_viewing', before: viewing });
  expect((await library.entry(titleId))?.viewings).toEqual([edited.viewing]);
});

test('is undone as one write', async () => {
  const { titleId, viewing, stub } = await logOne();
  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, rating: 3 }));

  await library.undoWrite(edited.writeId);

  const entry = await library.entry(titleId);
  expect(entry?.viewings).toEqual([viewing]);
  expect(entry?.stub).toMatchObject({ rating: stub.rating });
});

test('the rating of a film that came from its only viewing follows the correction', async () => {
  const { viewing } = await logOne();

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, rating: 3 }));

  expect(edited.stub?.rating).toBe(3);
});

test('a rating that the owner gave the title is never changed', async () => {
  const { titleId, viewing } = await logOne();
  await library.update([{ titleId, rating: 10 }], owner);

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, rating: 3 }));

  expect(edited.stub?.rating).toBe(10);
});

test('a rating that the owner cleared stays cleared', async () => {
  const { titleId, viewing } = await logOne();
  await library.update([{ titleId, rating: null }], owner);

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, rating: 3 }));

  expect(edited.stub?.rating).toBeNull();
});

test('two ratings that were both empty are the same, and follow', async () => {
  const { viewing } = await logOne({ rating: undefined });

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, rating: 3 }));

  expect(edited.stub?.rating).toBe(3);
});

test('nor is that of a series, or of a film with several viewings', async () => {
  const first = await logOne({ seasonNumber: 1 }, { kind: 'series' });
  expect(
    acceptedIn(await library.edit({ viewingId: first.viewing.id, rating: 3 })).stub?.rating,
  ).toBeNull();

  const film = await logOne({}, { name: 'Lantern Bay' });
  await library.log([
    { titleId: film.titleId, watchedOn: '2026-12-20', datePrecision: 'day', rating: 8 },
  ]);
  expect(
    acceptedIn(await library.edit({ viewingId: film.viewing.id, rating: 3 })).stub?.rating,
  ).toBe(8);
});

test('a film viewing that is now finished makes the title watched', async () => {
  const { viewing, stub } = await logOne({ completed: false });
  expect(stub.status).toBe('watching');

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, completed: true }));

  expect(edited.stub?.status).toBe('watched');
});

test('a dropped film that turns out to be finished says which status it had', async () => {
  const { titleId, viewing } = await logOne({ completed: false });
  await library.update([{ titleId, status: 'dropped' }], owner);

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, completed: true }));

  expect(edited.stub?.status).toBe('watched');
  expect(edited.formerStatus).toBe('dropped');
  expect(
    acceptedIn(await library.edit({ viewingId: viewing.id, rating: 3 })).formerStatus,
  ).toBeNull();
});

test('saying what is there already writes nothing', async () => {
  const { viewing, stub } = await logOne();

  const same = acceptedIn(await library.edit({ viewingId: viewing.id, rating: 8 }));

  expect(same.outcome).toBe('unchanged');
  expect(same.stub?.version).toBe(stub.version);
});

test('a date is cleared by null alone', async () => {
  const { viewing } = await logOne({ watchedOn: '2026-12-01', datePrecision: 'month' });

  const edited = acceptedIn(await library.edit({ viewingId: viewing.id, watchedOn: null }));

  expect(edited.viewing).toMatchObject({ watchedOn: null, datePrecision: 'unknown', rating: 8 });
});

test('a series viewing keeps a season and a film none', async () => {
  const series = await logOne({ seasonNumber: 1 }, { kind: 'series' });
  expect(codesIn(await library.edit({ viewingId: series.viewing.id, seasonNumber: null }))).toEqual(
    ['season_needed'],
  );
  const film = await logOne({}, { name: 'Lantern Bay' });
  expect(codesIn(await library.edit({ viewingId: film.viewing.id, seasonNumber: 1 }))).toEqual([
    'season_not_allowed',
  ]);
});

test('a date that has not come is refused', async () => {
  const { viewing } = await logOne();

  const result = await library.edit({
    viewingId: viewing.id,
    watchedOn: '2026-12-25',
    datePrecision: 'day',
  });

  expect(codesIn(result)).toEqual(['date_in_future']);
});

test('a stale version is refused with the current stub', async () => {
  const { titleId, viewing, stub: old } = await logOne();
  const { stub } = acceptedIn(await library.update([{ titleId, rating: 3 }], owner));

  const refused = refusedIn(
    await library.edit({
      viewingId: viewing.id,
      seen: { id: old.id, version: old.version },
      rating: 2,
    }),
  );

  expect(refused).toMatchObject({ code: 'conflict', current: [{ record: stub }] });
});

test('a viewing that is not there is refused', async () => {
  const { viewing } = await logOne();
  await library.remove({ viewingId: viewing.id });

  expect(codesIn(await library.edit({ viewingId: viewing.id, rating: 2 }))).toEqual([
    'viewing_not_found',
  ]);
});
