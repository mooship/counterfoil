import { beforeEach, expect, test } from 'vitest';
import { MAX_STEPS_PER_SERIES, SERIES_PER_STEP } from './ask-about-series.ts';
import { fetchFirstSeasons } from './fetch-first-seasons.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { createTestLibrary } from './in-memory/use-cases.ts';
import {
  CatalogueError,
  type CatalogueFailureReason,
  type CatalogueTitle,
} from './ports/catalogue-provider.ts';

const { signal } = new AbortController();

let library: ReturnType<typeof createTestLibrary>;
let asked: string[];
let failing: Map<string, CatalogueFailureReason>;

beforeEach(() => {
  library = createTestLibrary();
  asked = [];
  failing = new Map();
});

const recordOf = (externalId: string): CatalogueTitle => ({
  externalId,
  kind: 'series',
  name: `Series ${externalId}`,
  originalName: null,
  alternativeNames: [],
  year: 2001,
  endYear: 2003,
  runtimeMinutes: null,
  originalLanguage: null,
  overview: null,
  imageRef: null,
  genres: [],
  externalIds: [{ provider: 'tvmaze', externalId }],
  seasons: [{ number: 1, name: null, episodeCount: 8, premieredOn: '2001-02-03' }],
  source: 'tvmaze',
  sourceLicence: 'CC-BY-SA-4.0',
});

const catalogue = {
  ...createInMemoryCatalogue([], { id: 'tvmaze' }),
  async getTitle(externalId: string) {
    asked.push(externalId);
    const reason = failing.get(externalId);
    if (reason) throw new CatalogueError('tvmaze', reason);
    return externalId === 'gone' ? null : recordOf(externalId);
  },
};

const step = () => {
  const { jobs, seasons, newId, ports } = library;
  return fetchFirstSeasons({ jobs, seasons, newId, now: ports.now, catalogue }, signal);
};

async function runToEnd() {
  for (let steps = 0; steps < 100; steps += 1) {
    if (!(await step())) return steps;
    library.wait(10);
  }
  throw new Error('The run does not end');
}

/** A series that is over, and that the owner has on a stub. */
async function addSeries(externalId: string) {
  const title = await library.addTitle({ kind: 'series', name: `Series ${externalId}` });
  const after = { ...title, endYear: 2003, externalIds: [{ provider: 'tvmaze', externalId }] };
  const made = { id: library.newId(), createdAt: title.createdAt, operation: 'link_title' };
  const by = { actor: 'owner', clientId: null, clientName: null } as const;
  await library.ports.library.save([
    { changes: [{ ...made, ...by, entity: 'title', before: title, after }] },
  ]);
  await library.update([{ titleId: title.id, status: 'watching' }]);
  return title.id;
}

const seasonsOf = async (titleId: string) =>
  (await library.seasons.findSeasons(titleId, '2026-12-24')).map(({ number }) => number);
const ongoing = async () => {
  const from = { provider: 'tvmaze', after: null, year: 2026, limit: 10 } as const;
  const found = await library.seasons.listOngoing({ ...from, askedBefore: new Date(0) });
  return found.map(({ externalId }) => externalId);
};
const lastRun = async () => (await library.jobs.listRuns())[0];

test('a series gets its seasons at the next step after it was added, though it is over', async () => {
  expect(await step()).toBe(false);
  expect(await lastRun()).toBeUndefined();
  const titleId = await addSeries('1');

  expect(await step()).toBe(true);

  expect(await seasonsOf(titleId)).toEqual([1]);
  expect(await lastRun()).toMatchObject({
    name: 'first_seasons',
    done: 1,
    failed: 0,
    finishedAt: library.ports.now(),
  });
  // Without waiting for a week, and never again for the same series.
  const second = await addSeries('2');
  expect(await runToEnd()).toBe(1);
  expect(await seasonsOf(second)).toEqual([1]);
  await library.update([{ titleId, rating: 5 }]);
  expect(await step()).toBe(false);
  expect(asked).toEqual(['1', '2']);
});

test('many that were added at once are asked about in small steps', async () => {
  for (let place = 1; place <= SERIES_PER_STEP + 2; place += 1) await addSeries(`${place}`);

  await step();
  expect(asked).toEqual(['1', '2', '3', '4', '5']);
  expect(await runToEnd()).toBe(1);

  expect(asked).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  expect(await lastRun()).toMatchObject({ done: 7, failed: 0 });
});

test('one that the catalogue does not have is counted, and holds nothing up', async () => {
  await addSeries('gone');
  const other = await addSeries('1');

  expect(await runToEnd()).toBe(1);

  expect(await seasonsOf(other)).toEqual([1]);
  expect(await lastRun()).toMatchObject({ done: 1, failed: 1, errorCode: null });
  // It is over, and has been asked about.
  expect(await ongoing()).toEqual([]);
});

test('while the catalogue is down it asks for one at a time, and in the end passes it over', async () => {
  await addSeries('1');
  const second = await addSeries('2');
  failing.set('1', 'unavailable');

  expect(await runToEnd()).toBe(MAX_STEPS_PER_SERIES + 2);

  expect(asked).toEqual([...Array.from({ length: MAX_STEPS_PER_SERIES }, () => '1'), '2']);
  expect(await seasonsOf(second)).toEqual([1]);
  expect(await lastRun()).toMatchObject({ done: 1, failed: 1, errorCode: 'passed_over' });
  // The weekly run still has a go.
  expect(await ongoing()).toEqual(['1']);
});

test('of two steps at the same moment one asks', async () => {
  await addSeries('1');

  expect((await Promise.all([step(), step()])).sort()).toEqual([false, true]);
  expect(asked).toEqual(['1']);
});

test('changes that are about no such series are read only once', async () => {
  await library.addTitle();
  const { listUnasked } = library.seasons;
  const from: (string | null)[] = [];
  library.seasons.listUnasked = async (request) => {
    from.push(request.after);
    return listUnasked(request);
  };

  expect(await step()).toBe(false);
  expect(await step()).toBe(false);

  const [newest] = await library.changes();
  expect(from).toEqual([null, newest?.id]);
});
