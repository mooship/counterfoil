import { describe, expect, test } from 'vitest';
import { FIND_RECORD } from '#domain/change.ts';
import { findMissingRecords, TITLES_PER_STEP } from './find-missing-records.ts';
import { acceptedIn, createTestLibrary, owner } from './in-memory/use-cases.ts';
import {
  CatalogueError,
  type CatalogueFailureReason,
  type CatalogueTitle,
  type RecordSearch,
} from './ports/catalogue-provider.ts';

const { signal } = new AbortController();

const imdb = (number: number) => ({ provider: 'imdb', externalId: `tt990000${number}` });
const tvmaze = (number: number) => ({ provider: 'tvmaze', externalId: `90000${number}` });

function record(number: number, over: Partial<CatalogueTitle> = {}): CatalogueTitle {
  const externalId = `Q90000${number}`;
  return {
    externalId,
    kind: 'series',
    name: 'Lantern Bay (FR)',
    originalName: 'Baie des Lanternes',
    alternativeNames: ['The Bay'],
    year: 1987,
    endYear: 1990,
    runtimeMinutes: null,
    originalLanguage: 'fr',
    overview: null,
    imageRef: null,
    seasons: [],
    genres: ['drama'],
    externalIds: [imdb(number), { provider: 'wikidata', externalId }],
    source: 'wikidata',
    sourceLicence: 'CC0-1.0',
    ...over,
  };
}

function setUp(records: CatalogueTitle[] = [record(1)]) {
  const library = createTestLibrary();
  const asked: string[][] = [];
  const wikidata = {
    records,
    failure: null as CatalogueFailureReason | 'blocked' | 'crash' | null,
    /** An ID that any question holding it fails on, and with what. */
    poisoned: null as { id: string; reason: CatalogueFailureReason } | null,
  };
  const catalogue: RecordSearch = {
    async findByExternalIds(ids) {
      asked.push(ids.map(({ externalId }) => externalId));
      if (wikidata.failure === 'crash') throw new Error('An invented fault');
      const { poisoned } = wikidata;
      if (poisoned && ids.some(({ externalId }) => externalId === poisoned.id)) {
        throw new CatalogueError('wikidata', poisoned.reason);
      }
      if (wikidata.failure === 'blocked') {
        throw new CatalogueError('wikidata', 'bad_response', { isBlocked: true });
      }
      if (wikidata.failure) throw new CatalogueError('wikidata', wikidata.failure);
      const wanted = new Set(ids.map(({ externalId }) => externalId));
      return wikidata.records.filter((each) =>
        each.externalIds.some(({ externalId }) => wanted.has(externalId)),
      );
    },
  };
  const { jobs, newId, ports } = library;
  const step = () =>
    findMissingRecords({ jobs, newId, now: ports.now, library: ports.library, catalogue }, signal);
  /** A series as TVmaze alone gave it, which is what an add without Wikidata saves. */
  async function series(number: number, over: object = {}) {
    const title = await library.addTitle({
      kind: 'series',
      name: `Lantern Bay ${number}`,
      ...over,
    });
    const after = {
      ...title,
      externalIds: [imdb(number), tvmaze(number)],
      source: 'tvmaze',
      sourceLicence: 'CC-BY-SA-4.0',
    };
    await library.relink(title, after);
    return after;
  }
  const titleOf = async (id: string) => (await library.entry(id))?.title;
  const found = async () =>
    (await library.changes()).filter(({ operation }) => operation === FIND_RECORD);
  const lastRun = async () => (await jobs.listRuns()).find(({ name }) => name === 'record_search');
  /** As the trigger does, every ten minutes for this long. */
  async function runFor(days: number) {
    for (let runs = 0; runs < days * 24 * 6; runs += 1) {
      await step().catch(() => {});
      library.wait(10);
    }
  }
  return { library, asked, wikidata, step, runFor, series, titleOf, found, lastRun };
}

describe('a title that was saved without its Wikidata record', () => {
  test('gets it, in one change that fills only what was empty', async () => {
    const { library, step, series, titleOf, found } = setUp();
    const before = await series(1, { year: 1988 });
    await library.update([{ titleId: before.id, status: 'want', reaction: 'Soon' }], owner);
    const stub = (await library.entry(before.id))?.stub;

    expect(await step()).toBe(true);

    expect(await titleOf(before.id)).toMatchObject({
      name: 'Lantern Bay 1',
      year: 1988,
      originalName: 'Baie des Lanternes',
      originalLanguage: 'fr',
      genres: ['drama'],
      source: 'wikidata+tvmaze',
      externalIds: [imdb(1), tvmaze(1), { provider: 'wikidata', externalId: 'Q900001' }],
    });
    expect((await library.entry(before.id))?.stub).toEqual(stub);
    expect(await found()).toMatchObject([
      { actor: 'owner', clientId: null, clientName: null, entity: 'title', before },
    ]);
  });

  test('can be undone, and is then never given it again', async () => {
    const { library, asked, step, series, titleOf, found } = setUp();
    const before = await series(1);
    await step();
    const [change] = await found();

    acceptedIn(await library.undo(change?.id ?? '', owner));
    library.wait(10);

    expect(await titleOf(before.id)).toEqual(before);
    expect(await step()).toBe(false);
    expect(asked).toHaveLength(1);
  });

  test('is not given again one that the owner linked and then undid', async () => {
    const { library, asked, step, series, titleOf } = setUp();
    const before = await series(1);
    await library.relink(before, {
      ...before,
      source: 'wikidata+tvmaze',
      externalIds: [...before.externalIds, { provider: 'wikidata', externalId: 'Q900001' }],
    });
    const [link] = await library.changes();
    acceptedIn(await library.undo(link?.id ?? '', owner));

    expect(await step()).toBe(false);
    expect(await titleOf(before.id)).toEqual(before);
    expect(asked).toEqual([]);
  });

  test('is asked about once if Wikidata has no record of it', async () => {
    const { asked, step, series, lastRun } = setUp([]);
    await series(1);

    expect(await step()).toBe(true);
    expect(await step()).toBe(false);

    expect(asked).toHaveLength(1);
    expect(await lastRun()).toMatchObject({ done: 0, failed: 0 });
    expect((await lastRun())?.finishedAt).not.toBeNull();
  });

  test('that is added later is asked about then', async () => {
    const { asked, step, series } = setUp([]);
    await series(1);
    await step();

    await series(2);

    expect(await step()).toBe(true);
    expect(asked.at(-1)).toEqual([imdb(2).externalId, tvmaze(2).externalId]);
  });

  test('is asked about a few at a time, in one question', async () => {
    const count = TITLES_PER_STEP + 1;
    const { asked, step, series, found } = setUp(
      Array.from({ length: count }, (_, place) => record(place + 1)),
    );
    for (let number = 1; number <= count; number += 1) await series(number);

    await step();
    expect(asked).toHaveLength(1);
    expect(await found()).toHaveLength(TITLES_PER_STEP);
    await step();

    expect(await found()).toHaveLength(count);
    // One write each, to be undone each by itself.
    expect(new Set((await found()).map(({ writeId }) => writeId)).size).toBe(count);
    expect(await step()).toBe(false);
  });

  test('is not looked for if it has the record, or no ID to tell it by', async () => {
    const { library, asked, step, series } = setUp();
    await library.addTitle();
    const title = await series(1);
    await library.relink(title, { ...title, source: 'wikidata+tvmaze' });

    expect(await step()).toBe(false);
    expect(asked).toEqual([]);
  });
});

describe('only a certain match counts', () => {
  test.for([
    ['is of another kind', [record(1, { kind: 'film' })]],
    [
      'has another IMDb ID',
      [
        record(1, {
          externalIds: [imdb(2), tvmaze(1), { provider: 'wikidata', externalId: 'Q1' }],
        }),
      ],
    ],
    ['is one of two that share an ID', [record(1), record(2, { externalIds: [imdb(1)] })]],
  ] as const)('not a record that %s', async ([, records]) => {
    const { step, series, titleOf, found } = setUp([...records]);
    const before = await series(1);

    await step();

    expect(await titleOf(before.id)).toEqual(before);
    expect(await found()).toEqual([]);
  });

  test('not a record that another title holds an ID of', async () => {
    const holds = record(1, { externalIds: [imdb(1), tvmaze(2)] });
    const { step, series, titleOf, found } = setUp([holds]);
    const first = await series(1);
    const other = await series(2);

    await step();

    expect(await titleOf(first.id)).toEqual(first);
    expect(await titleOf(other.id)).toEqual(other);
    expect(await found()).toEqual([]);
  });
});

test('a run is finished when the last titles fill a step exactly', async () => {
  const { step, series, lastRun } = setUp([]);
  for (let number = 1; number <= TITLES_PER_STEP; number += 1) await series(number);

  await step();
  await step();

  expect((await lastRun())?.finishedAt).not.toBeNull();
});

describe('a catalogue that fails', () => {
  async function two() {
    const fixture = setUp([record(1), record(2)]);
    await fixture.series(1);
    await fixture.series(2);
    return fixture;
  }

  test.for(['rate_limited', 'timed_out', 'unavailable', 'bad_response'] as const)(
    'for two days with %s loses no title',
    async (reason) => {
      const { wikidata, runFor, found, lastRun } = await two();
      wikidata.failure = reason;
      await runFor(2);
      expect(await found()).toEqual([]);

      wikidata.failure = null;
      await runFor(1);

      expect(await found()).toHaveLength(2);
      expect(await lastRun()).toMatchObject({ done: 2, failed: 0, errorCode: null });
    },
  );

  // Longer than it takes to pass over a title that never gets an answer.
  test('because it limits us for a week loses no title', async () => {
    const { wikidata, runFor, found, lastRun } = await two();
    wikidata.failure = 'rate_limited';
    await runFor(7);

    wikidata.failure = null;
    await runFor(1);

    expect(await found()).toHaveLength(2);
    expect(await lastRun()).toMatchObject({ done: 2, failed: 0 });
  });

  test('is asked once an hour after the first hour', async () => {
    const { asked, wikidata, runFor } = await two();
    wikidata.failure = 'unavailable';

    await runFor(1);

    expect(asked).toHaveLength(6 + 23);
  });

  test('because it blocks us is asked once an hour, and loses no title, for a month', async () => {
    const { asked, wikidata, runFor, found, lastRun } = await two();
    wikidata.failure = 'blocked';
    await runFor(30);
    expect(asked).toHaveLength(30 * 24);
    expect(await lastRun()).toMatchObject({ failed: 0, errorCode: null });

    wikidata.failure = null;
    await runFor(1);

    expect(await found()).toHaveLength(2);
  });

  test.for(['unavailable', 'timed_out', 'bad_response'] as const)(
    'with %s on one title only passes that one over in the end',
    async (reason) => {
      const { wikidata, runFor, found, lastRun } = await two();
      wikidata.poisoned = { id: imdb(1).externalId, reason };

      await runFor(6);

      expect(await found()).toHaveLength(1);
      expect(await lastRun()).toMatchObject({ done: 1, failed: 1, errorCode: 'passed_over' });
    },
  );

  test('in a way that breaks the step passes the title over too', async () => {
    const fixture = setUp();
    await fixture.series(1);
    fixture.wikidata.failure = 'crash';

    await fixture.runFor(6);

    expect(await fixture.lastRun()).toMatchObject({ failed: 1, errorCode: 'passed_over' });
    expect(fixture.asked).toHaveLength(102);
  });
});

test('a title that changed while Wikidata was asked keeps the change, and is asked again', async () => {
  const { library, step, series, titleOf, found } = setUp();
  const before = await series(1);
  const renamed = { ...before, name: 'Lantern Bay, renamed' };
  const { save } = library.ports.library;
  library.ports.library.save = async (...args) => {
    library.ports.library.save = save;
    await library.relink(before, renamed);
    return save(...args);
  };

  await step();
  expect(await titleOf(before.id)).toEqual(renamed);
  await step();

  expect(await titleOf(before.id)).toMatchObject({ name: 'Lantern Bay, renamed' });
  expect(await found()).toHaveLength(1);
});
