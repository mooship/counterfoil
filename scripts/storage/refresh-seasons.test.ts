import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { SERIES_PER_STEP } from '#application/ask-about-series.ts';
import { fetchFirstSeasons } from '#application/fetch-first-seasons.ts';
import { forgetOldImport } from '#application/import/forget-old.ts';
import type { CatalogueProvider, CatalogueTitle } from '#application/ports/catalogue-provider.ts';
import { refreshSeasons } from '#application/refresh-seasons.ts';
import { runNextJob } from '#application/run-next-job.ts';
import { createD1LibraryImport } from '#infrastructure/d1/library-import.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { readLibrary } from '../migrations/library.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

const QUERY_LIMIT = 50;
const { signal } = new AbortController();

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

beforeEach(() => local.empty());

/** Series that were watched once, in 2025, each linked to the record with its number. */
async function addSeries(count: number): Promise<void> {
  const make = createExamples();
  const writes = Array.from({ length: count }, (_, place) => {
    const title = make.title({
      kind: 'series',
      name: `Series ${place}`,
      externalIds: [{ provider: 'tvmaze', externalId: `${place}` }],
    });
    const stub = make.stub(title, { status: 'watching' });
    const viewings = [
      make.viewing(stub, '2025-05-06', { seasonNumber: 1 }),
      make.viewing(stub, '2024-05-06', { seasonNumber: 1 }),
    ];
    return make.creation({ title, stub, viewings });
  });
  const { library } = createD1Storage(local.d1);
  for (let start = 0; start < count; start += 250) {
    await saveAll(library, writes.slice(start, start + 250));
  }
}

/** Every series has five seasons, and one in ten a sixth that is new. */
function createCatalogue() {
  const asked: string[] = [];
  const catalogue: CatalogueProvider = {
    id: 'tvmaze',
    search: async () => [],
    async getTitle(externalId): Promise<CatalogueTitle> {
      asked.push(externalId);
      const last = Number(externalId) % 10 === 0 ? 6 : 5;
      return {
        externalId,
        kind: 'series',
        name: `Series ${externalId}`,
        originalName: null,
        alternativeNames: [],
        year: 2018,
        endYear: null,
        runtimeMinutes: null,
        originalLanguage: null,
        overview: null,
        imageRef: null,
        genres: [],
        externalIds: [{ provider: 'tvmaze', externalId }],
        seasons: Array.from({ length: last }, (_, place) => ({
          number: place + 1,
          name: null,
          episodeCount: 8,
          premieredOn: place === 5 ? '2027-02-03' : `${2018 + place}-02-03`,
        })),
        source: 'tvmaze',
        sourceLicence: 'CC-BY-SA-4.0',
      };
    },
  };
  return { asked, catalogue };
}

/** What the reads among the queries cost, by asking them again. */
async function countRowsRead(ran: ReturnType<typeof watch>['ran']): Promise<number> {
  let rows = 0;
  for (const { sql, values } of ran.filter((each) => /^\s*(select|with)/i.test(each.sql))) {
    const { meta } = await local.d1
      .prepare(sql)
      .bind(...values)
      .run();
    rows += meta.rows_read;
  }
  return rows;
}

let generators = 0;

/** A Worker with a clock that only moves when told to. */
function createWorker(d1: D1Database, catalogue: CatalogueProvider) {
  let time = Date.UTC(2026, 11, 28);
  generators += 1;
  const byte = generators % 256;
  const newId = createUuidV7({
    now: () => time,
    randomBytes: (length) => new Uint8Array(length).fill(byte),
  });
  const { jobs, seasons } = createD1Storage(d1);
  const ports = { jobs, seasons, catalogue, newId, now: () => new Date(time) };
  const step = () => refreshSeasons(ports, signal);
  return {
    jobs,
    seasons,
    step,
    firstStep: () => fetchFirstSeasons(ports, signal),
    async runToEnd(): Promise<number> {
      let steps = 0;
      while (await step()) {
        steps += 1;
        time += 10 * 60_000;
      }
      return steps;
    },
  };
}

/** Breaks at one trip to the database: before it, after it, or at one statement of a batch. */
type Break = { trip: number; at: 'before' | 'after' | number };

function breakingAt(d1: D1Database, { trip, at }: Break) {
  let trips = 0;
  const originals = new WeakMap<object, D1PreparedStatement>();
  const travel = async <Result>(go: () => Promise<Result>): Promise<Result> => {
    trips += 1;
    if (trips !== trip) return go();
    if (at !== 'before') await go();
    throw new Error('An invented fault');
  };
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values)),
      run: () => travel(() => statement.run()),
      all: () => travel(() => statement.all()),
      raw: () => travel(() => statement.raw()),
    } as unknown as D1PreparedStatement;
    originals.set(wrapped, statement);
    return wrapped;
  };
  return {
    trips: () => trips,
    d1: {
      prepare: (sql: string) => wrap(d1.prepare(sql)),
      batch: (wrapped: D1PreparedStatement[]) =>
        travel(() => {
          const statements = wrapped.flatMap((statement) => originals.get(statement) ?? []);
          if (trips === trip && typeof at === 'number') {
            // Fails on its check, and so takes the whole batch with it.
            statements.splice(at, 0, d1.prepare('UPDATE scheduled_jobs SET done = -1'));
          }
          return d1.batch(statements);
        }),
    } as unknown as D1Database,
  };
}

/** Everything but the marks of time and chance. */
async function resultIn(d1: D1Database) {
  const library = await readLibrary(d1);
  const plain = (table: string) =>
    (library.get(table) ?? [])
      .map(
        ({ id, step_id, started_at, finished_at, answered_at, created_at, updated_at, ...row }) =>
          JSON.stringify(row),
      )
      .sort();
  return {
    seasons: plain('seasons'),
    refreshes: plain('season_refreshes'),
    job: plain('scheduled_jobs'),
    isFinished: library.get('scheduled_jobs')?.[0]?.['finished_at'] !== null,
  };
}

const breaks: Break[] = [
  ...[1, 2, 3, 4].flatMap((trip) => [
    { trip, at: 'before' } as const,
    { trip, at: 'after' } as const,
  ]),
  ...[0, 1, 2, 3, 4, 5].map((at) => ({ trip: 4, at })),
];

test('a run that breaks off anywhere ends as one that did not', async () => {
  const count = SERIES_PER_STEP + 2;
  await addSeries(count);
  const whole = createCatalogue();
  await createWorker(local.d1, whole.catalogue).runToEnd();
  const expected = await resultIn(local.d1);
  expect(expected.isFinished).toBe(true);
  expect(expected.refreshes).toHaveLength(count);

  for (const each of breaks) {
    await local.d1.batch(
      ['seasons', 'season_refreshes', 'scheduled_jobs'].map((table) =>
        local.d1.prepare(`DELETE FROM ${table}`),
      ),
    );
    const { catalogue } = createCatalogue();
    const breaking = breakingAt(local.d1, each);
    const isBroken = await createWorker(breaking.d1, catalogue)
      .step()
      .then(
        () => false,
        () => true,
      );
    expect([each, isBroken, breaking.trips()]).toEqual([each, true, each.trip]);

    await createWorker(local.d1, catalogue).runToEnd();
    expect([each, await resultIn(local.d1)]).toEqual([each, expected]);
  }
}, 30_000);

test('of ten steps at the same moment one asks, and the run ends as it would have', async () => {
  await addSeries(3);
  const { asked, catalogue } = createCatalogue();
  const workers = Array.from({ length: 10 }, () => createWorker(local.d1, catalogue));

  const steps = await Promise.all(workers.map(({ step }) => step()));

  expect(steps.filter(Boolean).length).toBeGreaterThanOrEqual(1);
  await workers[0]?.runToEnd();
  const { job, refreshes, isFinished } = await resultIn(local.d1);
  expect(isFinished).toBe(true);
  expect(refreshes).toHaveLength(3);
  expect(job).toEqual([expect.stringContaining('"done":3,"failed":0')]);
  expect(new Set(asked).size).toBe(3);
});

test('2,000 series take a fixed number of cheap queries for each step, and less than a week', async () => {
  const count = 2000;
  await addSeries(count);
  const watched = watch(local.d1);
  const { asked, catalogue } = createCatalogue();
  const worker = createWorker(watched.d1, catalogue);
  const rowsRead = () => countRowsRead(watched.ran);

  await worker.step();
  expect(watched.ran).toHaveLength(8);
  expect(watched.ran.length).toBeLessThan(QUERY_LIMIT);
  expect(asked).toHaveLength(SERIES_PER_STEP);
  expect(await rowsRead()).toBeLessThan(100);

  const steps = 1 + (await worker.runToEnd());
  expect(asked).toHaveLength(count);
  expect(new Set(asked).size).toBe(count);
  expect(await worker.jobs.listRuns()).toMatchObject([{ done: count, failed: 0 }]);
  // Six in an hour, as the trigger in cloudflare.config.ts has it.
  expect(steps / 6 / 24).toBeLessThan(3);

  // A step with nothing to do is one read of one row.
  watched.ran.length = 0;
  expect(await worker.step()).toBe(false);
  expect(watched.ran).toHaveLength(1);
  expect(await rowsRead()).toBeLessThanOrEqual(1);

  // The list has to look at every series that was watched, but at each table only once.
  watched.ran.length = 0;
  const page = await worker.seasons.listNew(
    { includeDropped: false, today: '2026-12-28' },
    { limit: 50 },
  );
  expect(page.items).toHaveLength(50);
  expect(watched.ran).toHaveLength(1);
  const rows = await rowsRead();
  expect(rows).toBeLessThan(count * 15);
  const [query] = watched.ran;
  const { results: plan } = await local.d1
    .prepare(`EXPLAIN QUERY PLAN ${query?.sql}`)
    .bind(...(query?.values ?? []))
    .all<{ detail: string }>();
  const scanned = plan.map(({ detail }) => detail).filter((detail) => detail.startsWith('SCAN'));
  expect(scanned).toEqual([
    'SCAN season_refreshes',
    // What came of the scan before it, and no table.
    'SCAN (subquery-5)',
    'SCAN by_stub',
    // The local dates of one stub, which are a value of its row.
    'SCAN json_each VIRTUAL TABLE INDEX 1:',
    'SCAN json_each VIRTUAL TABLE INDEX 1:',
    'SCAN newest',
    'SCAN json_each VIRTUAL TABLE INDEX 1:',
  ]);
}, 60_000);

test('one whole run of the trigger takes 13 queries at most', async () => {
  await addSeries(SERIES_PER_STEP);
  const watched = watch(local.d1);
  const { catalogue } = createCatalogue();
  // One is not there, which takes a statement of its own.
  const missingOne: CatalogueProvider = {
    ...catalogue,
    getTitle: async (externalId, abort) =>
      externalId === '0' ? null : catalogue.getTitle(externalId, abort),
  };
  const newId = createTestIds();
  const now = () => new Date(Date.UTC(2026, 11, 28));
  const { jobs, seasons } = createD1Storage(watched.d1);
  const ports = { jobs, seasons, newId, now, catalogue: missingOne };
  // The series are new, so each has its seasons already by the time there is nothing to add.
  while (await fetchFirstSeasons(ports, signal));
  // A change that is about no series, so the first job reads it and moves past it.
  const make = createExamples();
  const added = make.change('title', null, make.title());
  // After all the others, whichever generator made those.
  const last = '01ffffff-ffff-7fff-bfff-ffffffffffff';
  await createD1Storage(local.d1).library.save([{ changes: [{ ...added, id: last }] }]);
  const imports = createD1LibraryImport(watched.d1, newId);
  watched.ran.length = 0;

  await forgetOldImport({ imports, now });
  await runNextJob(
    [
      { name: 'first_seasons', step: () => fetchFirstSeasons(ports, signal) },
      { name: 'season_refresh', step: () => refreshSeasons(ports, signal) },
    ],
    { jobs, now },
  );

  expect(watched.ran).toHaveLength(13);
});

test('looking for series that were just added costs little in a large library', async () => {
  await addSeries(2000);
  const watched = watch(local.d1);
  const { asked, catalogue } = createCatalogue();
  const worker = createWorker(watched.d1, catalogue);

  expect(await worker.firstStep()).toBe(true);
  expect(asked).toHaveLength(SERIES_PER_STEP);
  expect(watched.ran.length).toBeLessThan(QUERY_LIMIT);
  // Most of it for the 500 changes that it looks through, and nothing for the rest.
  expect(await countRowsRead(watched.ran)).toBeLessThan(5000);

  let steps = 1;
  while (await worker.firstStep()) steps += 1;
  expect(asked).toHaveLength(2000);
  expect(steps).toBeLessThanOrEqual(2000 / SERIES_PER_STEP + 1);

  watched.ran.length = 0;
  expect(await worker.firstStep()).toBe(false);
  expect(watched.ran).toHaveLength(2);
  expect(await countRowsRead(watched.ran)).toBeLessThan(10);
}, 60_000);
