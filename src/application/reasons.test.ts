import { beforeEach, describe, expect, test } from 'vitest';
import {
  acceptedIn,
  codesIn,
  createTestLibrary,
  giveSeasons,
  owner,
  seasonsTo,
} from './in-memory/use-cases.ts';

let example: ReturnType<typeof createTestLibrary>;
let filmId: string;
let seriesId: string;

beforeEach(async () => {
  example = createTestLibrary();
  filmId = (await example.addTitle({ kind: 'film' })).id;
  seriesId = (await example.addTitle({ kind: 'series', name: 'Orchard Street' })).id;
  await giveSeasons(example.ports, seriesId, seasonsTo(3));
});

const log = async (titleId: string, values: object = {}) => {
  example.wait(60);
  const season = titleId === seriesId ? { seasonNumber: 1 } : {};
  return acceptedIn(await example.log([{ titleId, ...season, ...values }]));
};
const update = async (titleId: string, values: object, sender = owner) => {
  example.wait(60);
  return example.update([{ titleId, ...values }], sender);
};
const stubOf = async (titleId: string) => (await example.entry(titleId))?.stub;
const viewingsOf = async (titleId: string) => (await example.entry(titleId))?.viewings ?? [];
async function seenOf(titleId: string) {
  const stub = await stubOf(titleId);
  return stub && { id: stub.id, version: stub.version };
}

describe('logging a viewing', () => {
  test('keeps its reasons, and none is an empty list', async () => {
    const { viewing } = await log(seriesId, { reasons: ['too_slow', 'gripping'] });
    expect(viewing?.reasons).toEqual(['gripping', 'too_slow']);
    expect((await stubOf(seriesId))?.reasons).toEqual([]);
    expect((await log(seriesId, { seasonNumber: 2, reasons: null })).viewing?.reasons).toEqual([]);
  });

  test('gives the stub those of a first film viewing whose rating it has', async () => {
    const { stub } = await log(filmId, { rating: 8, reasons: ['funny'] });
    expect(stub?.reasons).toEqual(['funny']);
  });

  test('never explains another rating', async () => {
    await update(filmId, { status: 'want', rating: 3 });
    const { stub, viewing } = await log(filmId, { rating: 8, reasons: ['funny'] });
    expect(viewing?.reasons).toEqual(['funny']);
    expect(stub?.reasons).toEqual([]);
  });

  test('does not replace those of the stub', async () => {
    await update(filmId, { status: 'want', reasons: ['too_slow'] });
    const { stub } = await log(filmId, { reasons: ['funny'] });
    expect(stub?.reasons).toEqual(['too_slow']);
  });

  test('gives an unrated stub none of an unrated rewatch', async () => {
    await log(filmId);
    await log(filmId, { isRewatch: true, reasons: ['funny'] });

    expect((await stubOf(filmId))?.reasons).toEqual([]);
  });

  test('again with only a reaction does not bring back cleared reasons of the stub', async () => {
    const day = { watchedOn: '2026-12-20', datePrecision: 'day' };
    await log(filmId, { ...day, rating: 8, reasons: ['funny'] });
    await update(filmId, { reasons: null });

    const { filled } = await log(filmId, { ...day, reaction: 'Good' });

    expect(filled).toEqual(['reaction']);
    expect((await stubOf(filmId))?.reasons).toEqual([]);
  });

  test('again fills in reasons where there are none, and never replaces them', async () => {
    const day = { watchedOn: '2026-12-20', datePrecision: 'day' };
    await log(filmId, { ...day, rating: 8 });

    const filled = await log(filmId, { ...day, reasons: ['funny'] });
    expect(filled).toMatchObject({ outcome: 'saved', filled: ['reasons'], notSaved: [] });
    expect(filled.viewing?.reasons).toEqual(['funny']);

    const kept = await log(filmId, { ...day, reasons: ['gripping'] });
    expect(kept).toMatchObject({ outcome: 'already_logged', notSaved: ['reasons'] });
    expect(kept.viewing?.reasons).toEqual(['funny']);
  });
});

describe('correcting a viewing', () => {
  test('changes the reasons, leaves them if omitted and clears them with null', async () => {
    const { viewing } = await log(seriesId, { reasons: ['funny'] });
    const edit = async (values: object) =>
      acceptedIn(await example.edit({ viewingId: viewing?.id, ...values }, owner)).viewing?.reasons;

    expect(await edit({ reasons: ['gripping'] })).toEqual(['gripping']);
    expect(await edit({ rating: 5 })).toEqual(['gripping']);
    expect(await edit({ reasons: null })).toEqual([]);
  });

  test('corrects the stub of a film with only that viewing', async () => {
    const { viewing } = await log(filmId, { rating: 8, reasons: ['funny'] });

    await example.edit({ viewingId: viewing?.id, rating: 3, reasons: ['too_slow'] }, owner);

    expect(await stubOf(filmId)).toMatchObject({ rating: 3, reasons: ['too_slow'] });
  });

  test('leaves the stub of a film with another viewing', async () => {
    const { viewing } = await log(filmId, { rating: 8, reasons: ['funny'] });
    await log(filmId, { isRewatch: true });

    await example.edit({ viewingId: viewing?.id, reasons: ['too_slow'] }, owner);

    expect((await stubOf(filmId))?.reasons).toEqual(['funny']);
  });

  test('leaves a stub with another rating, or with reasons of its own', async () => {
    const { viewing } = await log(filmId, { rating: 8 });
    await update(filmId, { rating: 5 });
    await example.edit({ viewingId: viewing?.id, reasons: ['funny'] }, owner);
    expect((await stubOf(filmId))?.reasons).toEqual([]);

    await update(filmId, { rating: 8, reasons: ['gripping'] });
    await example.edit({ viewingId: viewing?.id, reasons: ['too_slow'] }, owner);
    expect((await stubOf(filmId))?.reasons).toEqual(['gripping']);
  });
});

describe('updating a stub', () => {
  test('writes, leaves and clears reasons', async () => {
    await update(filmId, { status: 'watched', reasons: ['funny'] });
    await update(filmId, { rating: 2 });
    expect((await stubOf(filmId))?.reasons).toEqual(['funny']);
    await update(filmId, { reasons: [] });
    expect((await stubOf(filmId))?.reasons).toEqual([]);
  });

  test.for([['gripping'], [], null])(
    'needs the version seen by an assistant to make them %j',
    async (reasons) => {
      await update(filmId, { status: 'watched', reasons: ['funny'] });
      const assistant = {
        actor: 'assistant',
        clientId: 'example',
        clientName: 'Example',
        begunAt: new Date(0),
      } as const;

      expect(codesIn(await update(filmId, { reasons }, assistant))).toEqual(['conflict']);
      const seen = await seenOf(filmId);
      expect(codesIn(await update(filmId, { reasons, seen }, assistant))).toEqual(['saved']);
    },
  );

  test('moves the season that the verdict covers', async () => {
    await log(seriesId);
    await update(seriesId, { reasons: ['gripping'] });
    expect((await stubOf(seriesId))?.ratedAfterSeason).toBe(1);

    await log(seriesId, { seasonNumber: 2 });
    await update(seriesId, { reasons: ['gripping'], status: 'paused' });
    expect((await stubOf(seriesId))?.ratedAfterSeason).toBe(1);

    await update(seriesId, { rating: 8 });
    await update(seriesId, { rating: null });
    expect((await stubOf(seriesId))?.ratedAfterSeason).toBe(2);
    await update(seriesId, { reasons: null });
    expect((await stubOf(seriesId))?.ratedAfterSeason).toBeNull();
  });
});

describe('every season so far', () => {
  const every = (values: object) => example.every({ titleId: seriesId, ...values });

  test('gives reasons to the stub and to no viewing', async () => {
    acceptedIn(await every({ reasons: ['funny'] }));

    expect((await stubOf(seriesId))?.reasons).toEqual(['funny']);
    expect((await viewingsOf(seriesId)).map(({ reasons }) => reasons)).toEqual([[], [], []]);
  });

  test('replaces or clears them only for who has seen the stub', async () => {
    await every({ reasons: ['funny'] });

    expect(codesIn(await every({ reasons: ['gripping'] }))).toEqual(['conflict']);
    expect(codesIn(await every({ reasons: null }))).toEqual(['conflict']);
    expect(codesIn(await every({}))).toEqual(['unchanged']);
    acceptedIn(await every({ reasons: null, seen: await seenOf(seriesId) }));
    expect((await stubOf(seriesId))?.reasons).toEqual([]);
  });
});

describe('undo', () => {
  test('puts reasons back', async () => {
    await update(filmId, { status: 'watched', reasons: ['funny'] });
    const { writeId } = acceptedIn(await update(filmId, { reasons: ['too_slow'] }));

    acceptedIn(await example.undoWrite(writeId, owner));

    expect((await stubOf(filmId))?.reasons).toEqual(['funny']);
  });

  test('refuses if they were changed since', async () => {
    const first = await log(seriesId, { reasons: ['funny'] });
    await example.edit({ viewingId: first.viewing?.id, reasons: ['gripping'] }, owner);

    expect(codesIn(await example.undoWrite(first.writeId, owner))).toEqual(['newer_change']);
  });
});

test('a drop without reasons of its own has those of the latest viewing with some', async () => {
  await log(seriesId, { reasons: ['gripping'] });
  await log(seriesId, { seasonNumber: 2, reasons: ['too_slow'] });
  await log(seriesId, { seasonNumber: 3, resultingStatus: 'dropped' });

  expect((await example.profile()).dropped.items[0]).toMatchObject({
    reasons: ['too_slow'],
    reasonsSeason: 2,
  });

  await update(seriesId, { reasons: ['weak_ending'] });
  expect((await example.profile()).dropped.items[0]).toMatchObject({
    reasons: ['weak_ending'],
    reasonsSeason: null,
  });
});

test('the profile gives the reasons of stubs and of recent viewings', async () => {
  await log(filmId, {
    rating: 9,
    reasons: ['funny'],
    watchedOn: '2026-12-20',
    datePrecision: 'day',
  });

  const { liked, recentViewings } = await example.profile();

  expect(liked.items[0]).toMatchObject({ reasons: ['funny'] });
  expect(recentViewings.items[0]).toMatchObject({ reasons: ['funny'] });
});

test('a check of titles gives the reasons of the stub', async () => {
  await log(filmId, { rating: 9, reasons: ['funny'] });

  const [result] = await example.check([{ titleId: filmId }]);

  expect(result).toMatchObject({ outcome: 'found', title: { reasons: ['funny'] } });
});
