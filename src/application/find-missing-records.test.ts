import { describe, expect, test } from 'vitest';
import { FIND_RECORD } from '#domain/change.ts';
import { MAX_STEPS_PER_SERIES } from './ask-about-series.ts';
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
  const wikidata = { records, failure: null as CatalogueFailureReason | 'crash' | null };
  const catalogue: RecordSearch = {
    async findByExternalIds(ids) {
      asked.push(ids.map(({ externalId }) => externalId));
      if (wikidata.failure === 'crash') throw new Error('An invented fault');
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
  return { library, asked, wikidata, step, series, titleOf, found, lastRun };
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

describe('a catalogue that fails', () => {
  test.for(['rate_limited', 'timed_out', 'unavailable'] as const)(
    'as %s is asked again, however long it lasts',
    async (reason) => {
      const { library, wikidata, step, series, found, lastRun } = setUp();
      await series(1);
      wikidata.failure = reason;
      for (let steps = 0; steps <= MAX_STEPS_PER_SERIES + 1; steps += 1) {
        expect(await step()).toBe(true);
        library.wait(10);
      }
      expect(await found()).toEqual([]);

      wikidata.failure = null;
      await step();

      expect(await found()).toHaveLength(1);
      expect(await lastRun()).toMatchObject({ done: 1, failed: 0, errorCode: null });
    },
  );

  test.for(['bad_response', 'crash'] as const)(
    'with %s holds up one title only, and in the end it is passed over',
    async (failure) => {
      const { asked, wikidata, step, series, lastRun } = setUp();
      await series(1);
      await series(2);
      wikidata.failure = failure;
      for (let steps = 0; steps <= MAX_STEPS_PER_SERIES; steps += 1) {
        await step().catch(() => {});
      }

      expect(asked.slice(1).every((ids) => ids.length === 2)).toBe(true);
      expect(asked).toHaveLength(MAX_STEPS_PER_SERIES);
      expect(await lastRun()).toMatchObject({ failed: 1, errorCode: 'passed_over' });
      wikidata.failure = null;
      await step();
      expect(asked.at(-1)).toEqual([imdb(2).externalId, tvmaze(2).externalId]);
    },
  );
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
