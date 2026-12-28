import { beforeEach, describe, expect, test } from 'vitest';
import {
  acceptedIn,
  codesIn,
  createTestLibrary,
  giveSeasons,
  owner,
  refusedIn,
  seasonsTo,
} from './in-memory/use-cases.ts';

let example: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  example = createTestLibrary();
});

async function series({ seasons = seasonsTo(3), endYear = null as number | null } = {}) {
  const title = await example.addTitle({ kind: 'series', name: 'Orchard Street' });
  await giveSeasons(example.ports, title.id, seasons, { endYear });
  return title.id;
}

const every = (titleId: string, said: object = {}, key?: string) =>
  example.every({ titleId, ...said }, { ...owner, ...(key && { key }) });

const viewingsOf = async (titleId: string) => (await example.entry(titleId))?.viewings ?? [];
const stubOf = async (titleId: string) => (await example.entry(titleId))?.stub;
/** The stub of a title that is known to have one. */
async function savedStub(titleId: string) {
  const stub = await stubOf(titleId);
  if (!stub) throw new Error('There is no stub');
  return stub;
}
const season = (number: number, premieredOn: string) => ({
  number,
  name: null,
  episodeCount: null,
  premieredOn,
});

test('logs one finished viewing of each season that is out, in one write', async () => {
  const later = season(4, '2027-01-01');
  const titleId = await series({ seasons: [...seasonsTo(3), later] });

  const made = acceptedIn(await every(titleId));

  expect(made.records.map(({ entity }) => entity)).toEqual([
    'viewing',
    'viewing',
    'viewing',
    'stub',
  ]);
  const viewings = await viewingsOf(titleId);
  expect(viewings.map(({ seasonNumber }) => seasonNumber)).toEqual([1, 2, 3]);
  for (const viewing of viewings) {
    expect(viewing).toMatchObject({
      completed: true,
      watchedOn: null,
      datePrecision: 'unknown',
      rating: null,
      reaction: null,
    });
  }
  expect(await stubOf(titleId)).toMatchObject({ status: 'watching', version: 1 });
  expect(
    (await example.changes()).filter(({ operation }) => operation === 'log_every_season'),
  ).toHaveLength(4);
});

test('gives the viewings the date that is said, as much of it as is known', async () => {
  const titleId = await series();

  await every(titleId, { watchedOn: '2024-05-06', datePrecision: 'month' });

  expect((await viewingsOf(titleId)).map(({ watchedOn }) => watchedOn)).toEqual([
    '2024-05-01',
    '2024-05-01',
    '2024-05-01',
  ]);
});

test('puts the rating and reaction on the stub alone, as of the last season', async () => {
  const titleId = await series();

  await every(titleId, { rating: 9, reaction: 'All of it' });

  expect(await stubOf(titleId)).toMatchObject({
    rating: 9,
    reaction: 'All of it',
    ratedAfterSeason: 3,
  });
  expect((await viewingsOf(titleId)).every(({ rating }) => rating === null)).toBe(true);
});

test('leaves out the seasons that are logged, and finishes none twice', async () => {
  const titleId = await series();
  await example.log([{ titleId, seasonNumber: 2, rating: 7 }]);
  example.wait(60);

  await every(titleId);

  const viewings = await viewingsOf(titleId);
  expect(viewings.map(({ seasonNumber }) => seasonNumber)).toEqual([2, 1, 3]);
  expect(viewings[0]).toMatchObject({ rating: 7 });
});

test('finishes a viewing of the same date that was not finished', async () => {
  const titleId = await series({ seasons: seasonsTo(1) });
  const date = { watchedOn: '2024-05-06', datePrecision: 'day' };
  await example.log([{ titleId, seasonNumber: 1, completed: false, ...date }]);

  await every(titleId, date);

  expect(await viewingsOf(titleId)).toMatchObject([{ seasonNumber: 1, completed: true }]);
});

test('leaves an ended series watched', async () => {
  const titleId = await series({ endYear: 2025 });

  expect(acceptedIn(await every(titleId)).stub?.status).toBe('watched');
});

test.for([
  ['with the same key', 'press', 'press'],
  ['with a new key', 'first', 'second'],
])('a second press %s logs nothing more', async ([, first, second]) => {
  const titleId = await series();
  await every(titleId, {}, first);

  const again = await every(titleId, {}, second);

  expect(codesIn(again)).toEqual([first === second ? 'saved' : 'unchanged']);
  expect(await viewingsOf(titleId)).toHaveLength(3);
});

test('two at the same moment write once', async () => {
  const titleId = await series();

  const both = await Promise.all([every(titleId, {}, 'one'), every(titleId, {}, 'two')]);

  expect(both.flatMap(codesIn).sort()).toEqual(['conflict', 'saved']);
  expect(await viewingsOf(titleId)).toHaveLength(3);
});

describe('what the stub says already', () => {
  async function rated() {
    const titleId = await series();
    await example.update([{ titleId, status: 'watching', rating: 5, reaction: 'Fine' }], owner);
    return titleId;
  }

  test.for([[{ rating: 9 }], [{ reaction: 'Better' }]])(
    'is not replaced with %o by one who has not seen it',
    async ([said]) => {
      const titleId = await rated();

      const refused = refusedIn(await every(titleId, said));

      expect(refused).toMatchObject({ code: 'conflict', current: [{ entity: 'stub' }] });
      expect(await viewingsOf(titleId)).toEqual([]);
      expect(await stubOf(titleId)).toMatchObject({ rating: 5, reaction: 'Fine', version: 1 });
    },
  );

  test('is replaced by one who has seen the stub as it is', async () => {
    const titleId = await rated();
    const stub = await savedStub(titleId);

    await every(titleId, { rating: 9, seen: { id: stub.id, version: stub.version } });

    expect(await stubOf(titleId)).toMatchObject({ rating: 9, reaction: 'Fine' });
  });

  test('is not replaced by one who saw an older stub', async () => {
    const titleId = await rated();
    const stub = await savedStub(titleId);
    await example.update([{ titleId, rating: 6 }], owner);

    const seen = { id: stub.id, version: stub.version };

    expect(codesIn(await every(titleId, { rating: 9, seen }))).toEqual(['conflict']);
  });

  test('stands when the same is said again', async () => {
    const titleId = await rated();

    expect(codesIn(await every(titleId, { rating: 5, reaction: 'Fine' }))).toEqual(['saved']);
  });

  test('is changed with nothing to log, and the status stays', async () => {
    const titleId = await series();
    await every(titleId);
    await example.update([{ titleId, status: 'paused' }], owner);

    expect(codesIn(await every(titleId, { rating: 8 }))).toEqual(['saved']);
    expect(await stubOf(titleId)).toMatchObject({ status: 'paused', rating: 8 });
  });
});

describe('with no season that is out', () => {
  const coming = [season(1, '2027-01-01')];

  test('there is nothing to do', async () => {
    const titleId = await series({ seasons: coming });

    const first = await every(titleId, {}, 'press');
    const again = await every(titleId, {}, 'press');

    expect(codesIn(first)).toEqual(['unchanged']);
    expect(codesIn(again)).toEqual(['unchanged']);
    expect(await stubOf(titleId)).toBeNull();
  });

  test('a rating alone has no stub to go on', async () => {
    const titleId = await series({ seasons: coming });

    expect(codesIn(await every(titleId, { rating: 8 }))).toEqual(['status_needed']);
  });
});

test('one undo restores the viewings, the stub and the status', async () => {
  const titleId = await series();
  await example.update([{ titleId, status: 'paused', rating: 5 }], owner);
  const before = await savedStub(titleId);
  const seen = { id: before.id, version: before.version };
  const { writeId } = acceptedIn(await every(titleId, { rating: 9, seen }));

  expect(codesIn(await example.undoWrite(writeId, owner))).toEqual(['saved']);

  expect(await viewingsOf(titleId)).toEqual([]);
  expect(await stubOf(titleId)).toMatchObject({
    status: 'paused',
    rating: 5,
    ratedAfterSeason: null,
  });
});

describe('it refuses', () => {
  test('a day that has not come', async () => {
    const titleId = await series();
    const said = { watchedOn: '2026-12-25', datePrecision: 'day' };

    expect(codesIn(await every(titleId, said))).toEqual(['date_in_future']);
  });

  test('a film, and a title that is not there', async () => {
    const film = await example.addTitle();
    expect(codesIn(await every(film.id))).toEqual(['season_not_allowed']);
    const nobody = '01a2a558-f400-7001-8000-ffffffffffff';
    expect(codesIn(await every(nobody))).toEqual(['title_not_found']);
  });

  test('a list that is missing or old', async () => {
    const bare = await example.addTitle({ kind: 'series', name: 'Salt Road' });
    expect(codesIn(await every(bare.id))).toEqual(['seasons_missing']);
    const titleId = await series();
    example.wait(15 * 24 * 60);
    expect(codesIn(await every(titleId))).toEqual(['seasons_old']);
  });
});
