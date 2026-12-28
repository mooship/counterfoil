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

beforeEach(() => {
  example = createTestLibrary();
});

/** A series with these seasons, of which `watched` were logged some time ago. */
async function series(
  { seasons = seasonsTo(3), endYear = null as number | null, watched = [] as number[] } = {},
  values: object = {},
) {
  const title = await example.addTitle({ kind: 'series', name: 'Orchard Street', ...values });
  await giveSeasons(example.ports, title.id, seasons, { endYear });
  if (watched.length > 0) {
    await example.log(
      watched.map((seasonNumber) => ({ titleId: title.id, seasonNumber })),
      owner,
    );
    // Long enough that the same again is not taken for the same request.
    example.wait(60);
  }
  return title.id;
}

const finish = (titleId: string, seasonNumber: number, key?: string) =>
  example.finish({ titleId, seasonNumber }, { ...owner, ...(key && { key }) });

const seasonsOf = async (titleId: string) =>
  (await example.entry(titleId))?.viewings.map(({ seasonNumber }) => seasonNumber);

const season = (number: number, premieredOn: string) => ({
  number,
  name: null,
  episodeCount: null,
  premieredOn,
});

test('logs a finished viewing of the next season, dated today, with no rating', async () => {
  const titleId = await series({ watched: [1] });

  const made = acceptedIn(await finish(titleId, 2));

  expect(made).toMatchObject({ outcome: 'saved', formerStatus: null });
  expect(made.viewing).toMatchObject({
    seasonNumber: 2,
    completed: true,
    watchedOn: '2026-12-24',
    datePrecision: 'day',
    rating: null,
    reaction: null,
  });
  expect(made.stub).toMatchObject({ status: 'watching' });
});

test('takes today where the owner is', async () => {
  example.ports.configuredTimeZone = 'Pacific/Kiritimati';
  const titleId = await series();

  expect(acceptedIn(await finish(titleId, 1)).viewing?.watchedOn).toBe('2026-12-25');
});

describe('a second press', () => {
  test('with the same key gets the same answer, and logs nothing more', async () => {
    const titleId = await series();
    const first = acceptedIn(await finish(titleId, 1, 'press'));

    const again = await finish(titleId, 1, 'press');

    expect(again).toMatchObject({ isRepeat: true });
    expect(acceptedIn(again).writeId).toBe(first.writeId);
    expect(await seasonsOf(titleId)).toEqual([1]);
  });

  test('with a new key finds the season finished, and leaves the next one alone', async () => {
    const titleId = await series();
    await finish(titleId, 1, 'first');

    const again = acceptedIn(await finish(titleId, 1, 'second'));

    expect(again).toMatchObject({ outcome: 'already_logged', writeId: null });
    expect(again.viewing?.seasonNumber).toBe(1);
    expect(await seasonsOf(titleId)).toEqual([1]);
  });

  test('at the same moment writes once', async () => {
    const titleId = await series();

    const both = await Promise.all([finish(titleId, 1, 'one'), finish(titleId, 1, 'two')]);

    expect(both.flatMap(codesIn).sort()).toEqual(['conflict', 'saved']);
    expect(await seasonsOf(titleId)).toEqual([1]);
  });
});

test('a season watched again is already logged, and moves nothing', async () => {
  const titleId = await series({ watched: [1, 2] });
  await example.log([{ titleId, seasonNumber: 1, isRewatch: true }]);

  expect(codesIn(await finish(titleId, 1))).toEqual(['already_logged']);
  expect(codesIn(await finish(titleId, 3))).toEqual(['saved']);
});

test('a series picked up midway goes on from there', async () => {
  const titleId = await series({ seasons: seasonsTo(5), watched: [3] });

  expect(codesIn(await finish(titleId, 2))).toEqual(['not_next_season']);
  expect(codesIn(await finish(titleId, 5))).toEqual(['not_next_season']);
  expect(codesIn(await finish(titleId, 4))).toEqual(['saved']);
});

test('a season still to come, or not listed, is not the next one', async () => {
  const seasons = [...seasonsTo(1), season(2, '2027-01-01')];
  const titleId = await series({ seasons, watched: [1] });

  expect(codesIn(await finish(titleId, 2))).toEqual(['not_next_season']);
  expect(codesIn(await finish(titleId, 3))).toEqual(['not_next_season']);
});

test('the last season of an ended series leaves it watched, if all of it is logged', async () => {
  const titleId = await series({ seasons: seasonsTo(2), endYear: 2025, watched: [1] });

  const made = acceptedIn(await finish(titleId, 2));

  expect(made.stub?.status).toBe('watched');
  expect(made.formerStatus).toBe('watching');
});

test('the last season of an ended series leaves it being watched with some unlogged', async () => {
  const titleId = await series({ seasons: seasonsTo(3), endYear: 2025, watched: [2] });

  expect(acceptedIn(await finish(titleId, 3)).stub?.status).toBe('watching');
});

test.for(['paused', 'dropped', 'want'] as const)('a %s series is taken up', async (status) => {
  const titleId = await series();
  await example.update([{ titleId, status }], owner);

  const made = acceptedIn(await finish(titleId, 1));

  expect(made).toMatchObject({ formerStatus: status, stub: { status: 'watching' } });
});

test('a viewing of the season for today that was not finished is finished', async () => {
  const titleId = await series();
  const today = { watchedOn: '2026-12-24', datePrecision: 'day' };
  const logged = acceptedIn(
    await example.log([{ titleId, seasonNumber: 1, completed: false, rating: 6, ...today }]),
  ).viewing;

  const made = acceptedIn(await finish(titleId, 1));

  expect(made.viewing).toMatchObject({ id: logged?.id, completed: true, rating: 6 });
  expect(await seasonsOf(titleId)).toEqual([1]);
});

test('one undo restores the viewing and the status', async () => {
  const titleId = await series();
  await example.update([{ titleId, status: 'paused' }], owner);
  const before = await example.entry(titleId);
  const { writeId } = acceptedIn(await finish(titleId, 1));

  expect(codesIn(await example.undoWrite(writeId, owner))).toEqual(['saved']);

  const after = await example.entry(titleId);
  expect(after?.viewings).toEqual([]);
  expect(after?.stub).toMatchObject({ status: before?.stub?.status });
});

describe('it refuses', () => {
  test('a title that is not there', async () => {
    const nobody = '01a2a558-f400-7001-8000-ffffffffffff';
    expect(codesIn(await finish(nobody, 1))).toEqual(['title_not_found']);
  });

  test('a film', async () => {
    const film = await example.addTitle();
    expect(codesIn(await finish(film.id, 1))).toEqual(['season_not_allowed']);
  });

  test('a series whose seasons are not known', async () => {
    const title = await example.addTitle({ kind: 'series' });
    expect(codesIn(await finish(title.id, 1))).toEqual(['seasons_missing']);
    expect((await example.entry(title.id))?.stub).toBeNull();
  });

  test('a series whose seasons came from a record that it is no longer linked to', async () => {
    const titleId = await series();
    const title = (await example.entry(titleId))?.title;
    if (!title) throw new Error('There is no title');
    const other = { ...title, externalIds: [{ provider: 'tvmaze', externalId: 'other' }] };
    await example.relink(title, other);

    expect(codesIn(await finish(titleId, 1))).toEqual(['seasons_missing']);
  });

  test('a list that is old', async () => {
    const titleId = await series();
    example.wait(15 * 24 * 60);

    expect(codesIn(await finish(titleId, 1))).toEqual(['seasons_old']);
    expect(await seasonsOf(titleId)).toEqual([]);
  });

  test('but not a season that is logged already, however old the list is', async () => {
    const titleId = await series({ watched: [1] });
    example.wait(15 * 24 * 60);

    expect(codesIn(await finish(titleId, 1))).toEqual(['already_logged']);
  });
});
