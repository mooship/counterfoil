import { beforeEach, describe, expect, test } from 'vitest';
import type { Season } from '#domain/season.ts';
import { MAX_STEPS_PER_SERIES, SERIES_PER_STEP } from './ask-about-series.ts';
import { createTestLibrary } from './in-memory/use-cases.ts';
import {
  CatalogueError,
  type CatalogueFailureReason,
  type CatalogueProvider,
  type CatalogueTitle,
} from './ports/catalogue-provider.ts';
import { refreshSeasons } from './refresh-seasons.ts';

const { signal } = new AbortController();
const day = 24 * 60;
const week = 7 * day;

const season = (number: number, premieredOn: string | null = null): Season => ({
  number,
  name: null,
  episodeCount: null,
  premieredOn,
});

/** What the invented provider does when asked for a series: answers, fails or breaks. */
type Behaviour = Season[] | 'gone' | 'crash' | CatalogueFailureReason;

let library: ReturnType<typeof createTestLibrary>;
let asked: string[];
let behaviours: Map<string, Behaviour>;
let endYears: Map<string, number>;

beforeEach(() => {
  library = createTestLibrary();
  asked = [];
  behaviours = new Map();
  endYears = new Map();
});

const catalogue: CatalogueProvider = {
  id: 'tvmaze',
  search: async () => [],
  async getTitle(externalId): Promise<CatalogueTitle | null> {
    asked.push(externalId);
    const behaviour = behaviours.get(externalId) ?? [];
    if (behaviour === 'gone') return null;
    if (behaviour === 'crash') throw new Error('An invented fault');
    if (typeof behaviour === 'string') throw new CatalogueError('tvmaze', behaviour);
    return {
      externalId,
      kind: 'series',
      name: `Series ${externalId}`,
      originalName: null,
      alternativeNames: [],
      year: 2020,
      endYear: endYears.get(externalId) ?? null,
      runtimeMinutes: null,
      originalLanguage: null,
      overview: null,
      imageRef: null,
      genres: [],
      externalIds: [{ provider: 'tvmaze', externalId }],
      seasons: behaviour,
      source: 'tvmaze',
      sourceLicence: 'CC-BY-SA-4.0',
    };
  },
};

const step = () => {
  const { jobs, seasons, newId, ports } = library;
  return refreshSeasons({ jobs, seasons, newId, now: ports.now, catalogue }, signal);
};
const lastRun = async () => (await library.jobs.listRuns())[0];

/** Steps until there is nothing to do, and says how many did something. */
async function runToEnd(): Promise<number> {
  for (let steps = 0; steps < 100; steps += 1) {
    if (!(await step())) return steps;
    library.wait(10);
  }
  throw new Error('The run does not end');
}

/** Series that the owner has watched one season of, called 1, 2 and so on. */
async function addSeries(count: number, endYear: number | null = null): Promise<string[]> {
  const ids: string[] = [];
  for (let place = 1; place <= count; place += 1) {
    const title = await library.addTitle({ kind: 'series', name: `Series ${place}` });
    const after = {
      ...title,
      endYear,
      externalIds: [{ provider: 'tvmaze', externalId: `${place}` }],
    };
    await library.ports.library.save([
      {
        changes: [
          {
            id: library.newId(),
            actor: 'owner',
            clientId: null,
            clientName: null,
            operation: 'link_title',
            createdAt: title.createdAt,
            entity: 'title',
            before: title,
            after,
          },
        ],
      },
    ]);
    await library.log([{ titleId: title.id, seasonNumber: 1 }]);
    ids.push(title.id);
  }
  return ids;
}

const newSeasons = async () =>
  (
    await library.seasons.listNew({ includeDropped: false, today: '2026-12-28' }, { limit: 100 })
  ).items
    .map(({ title, season: { number } }) => `${title.name}: ${number}`)
    .sort();

const names = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, place) => `${from + place}`);

describe('a run', () => {
  test('goes through every series in small steps, and then rests for a week', async () => {
    await addSeries(12);
    const startedAt = library.ports.now();
    behaviours.set('7', [season(1, '2020-01-01'), season(2, '2027-01-01')]);

    expect(await step()).toBe(true);
    expect(asked).toEqual(names(1, SERIES_PER_STEP));
    expect(await lastRun()).toEqual({
      name: 'season_refresh',
      startedAt,
      finishedAt: null,
      done: SERIES_PER_STEP,
      failed: 0,
      errorCode: null,
    });
    library.wait(10);
    expect(await runToEnd()).toBe(2);
    expect(asked).toEqual(names(1, 12));
    expect(await lastRun()).toMatchObject({
      startedAt,
      finishedAt: new Date(startedAt.getTime() + 20 * 60_000),
      done: 12,
      failed: 0,
    });
    expect(await newSeasons()).toEqual(['Series 7: 2']);

    library.wait(week - 31);
    expect(await step()).toBe(false);
    expect(asked).toHaveLength(12);
    library.wait(1);
    expect(await step()).toBe(true);
    expect(await lastRun()).toMatchObject({ finishedAt: null, done: SERIES_PER_STEP });
  });

  test('ends at once if there are no series', async () => {
    const now = library.ports.now();
    expect(await runToEnd()).toBe(1);
    expect(await lastRun()).toMatchObject({ done: 0, failed: 0, finishedAt: now });
  });

  test('finds a season announced since the last one', async () => {
    await addSeries(1);
    behaviours.set('1', [season(1)]);
    await runToEnd();
    library.wait(week);
    behaviours.set('1', [season(1), season(2)]);
    await runToEnd();

    expect(await newSeasons()).toEqual(['Series 1: 2']);
  });

  test('asks about a series that is over again only after some months', async () => {
    await addSeries(2);
    endYears.set('1', 2025);
    await runToEnd();
    library.wait(week);
    await runToEnd();

    expect(asked).toEqual(['1', '2', '2']);

    // The end was a mistake, or the series was revived.
    endYears.clear();
    library.wait(12 * week);
    await runToEnd();
    library.wait(week);
    await runToEnd();
    expect(asked.slice(3)).toEqual(['1', '2', '1', '2']);
  });
});

describe('what cannot be refreshed', () => {
  test('is counted, holds nothing up, and keeps what is known', async () => {
    await addSeries(4);
    for (const name of names(1, 4)) behaviours.set(name, [season(2, '2027-01-01')]);
    await runToEnd();
    library.wait(week);
    behaviours.set('1', 'gone').set('2', 'bad_response').set('3', []);

    expect(await runToEnd()).toBe(1);

    expect(asked).toEqual([...names(1, 4), ...names(1, 4)]);
    expect(await lastRun()).toMatchObject({ done: 2, failed: 2, errorCode: null });
    expect(await newSeasons()).toHaveLength(4);
  });

  test.each(['rate_limited', 'timed_out', 'unavailable'] as const)(
    'waits for the next step if the provider is %s, and is then asked for again',
    async (reason) => {
      await addSeries(5);
      behaviours.set('2', reason);

      await step();
      expect(asked).toEqual(['1', '2']);
      expect(await lastRun()).toMatchObject({ done: 1, failed: 0, finishedAt: null });

      asked = [];
      behaviours.delete('2');
      await runToEnd();
      expect(asked).toEqual(names(2, 5));
      expect(await lastRun()).toMatchObject({ done: 5, failed: 0, errorCode: null });
    },
  );

  test('does not end the run when the provider fails among the last series', async () => {
    await addSeries(SERIES_PER_STEP + 2);
    behaviours.set('7', 'unavailable');

    await step();
    await step();
    expect(asked.at(-1)).toBe('7');
    expect(await lastRun()).toMatchObject({ done: 6, failed: 0, finishedAt: null });

    behaviours.delete('7');
    await runToEnd();
    expect(await lastRun()).toMatchObject({ done: 7, failed: 0, finishedAt: expect.any(Date) });
  });

  test('is passed over in the end if the provider fails for it every time', async () => {
    await addSeries(3);
    behaviours.set('2', 'unavailable');

    await runToEnd();

    expect(asked.filter((name) => name === '2')).toHaveLength(1 + MAX_STEPS_PER_SERIES);
    expect(asked.at(-1)).toBe('3');
    expect(await lastRun()).toMatchObject({
      done: 2,
      failed: 1,
      finishedAt: expect.any(Date),
      errorCode: 'passed_over',
    });
  });

  test('is little of the library after a day without the provider', async () => {
    await addSeries(30);
    for (const name of names(1, 30)) behaviours.set(name, 'unavailable');
    for (let steps = 0; steps < 6 * 24; steps += 1) {
      await step();
      library.wait(10);
    }
    expect(await lastRun()).toMatchObject({ done: 0, failed: 20, finishedAt: null });

    behaviours.clear();
    await runToEnd();
    expect(await lastRun()).toMatchObject({ done: 10, failed: 20 });
  });
});

describe('a series that is over, and that was never answered for', () => {
  const overMonths = async () => {
    for (let weeks = 0; weeks < 14; weeks += 1) {
      await runToEnd();
      library.wait(week);
    }
  };

  test.each(['gone', 'bad_response'] as const)(
    'is asked about once if it is %s',
    async (answer) => {
      await addSeries(1, 2025);
      behaviours.set('1', answer);

      await overMonths();

      expect(asked).toEqual(['1']);
    },
  );

  test('is not asked about for ever if the provider fails for it every time', async () => {
    await addSeries(1, 2025);
    behaviours.set('1', 'unavailable');

    await overMonths();

    expect(asked).toHaveLength(MAX_STEPS_PER_SERIES);
  });

  test('is asked about again after a fault that passes', async () => {
    await addSeries(1, 2025);
    behaviours.set('1', 'timed_out');
    await step();
    behaviours.set('1', [season(2, '2027-01-01')]);
    library.wait(10);

    await runToEnd();

    expect(await newSeasons()).toEqual(['Series 1: 2']);
  });
});

describe('a step that was cut short', () => {
  test('is done again one series at a time, until the one that did it is passed over', async () => {
    await addSeries(8);
    behaviours.set('3', 'crash');

    /** What each step asked for, with whether it broke off. */
    const steps: [string, boolean][] = [];
    for (let place = 0; place < 4 + MAX_STEPS_PER_SERIES; place += 1) {
      asked = [];
      const isBroken = await step().then(
        () => false,
        () => true,
      );
      steps.push([asked.join(), isBroken]);
    }
    expect(steps).toEqual([
      ['1,2,3', true],
      ['1', false],
      ['2,3', true],
      ['2', false],
      ...Array.from({ length: MAX_STEPS_PER_SERIES }, () => ['3', true]),
    ]);
    expect(await lastRun()).toMatchObject({ done: 2, failed: 0, errorCode: null });

    // The code is there even though the platform may end a step before it can say anything.
    asked = [];
    await step();
    expect(asked).toEqual([]);
    expect(await lastRun()).toMatchObject({ done: 2, failed: 1, errorCode: 'passed_over' });

    await runToEnd();
    expect(asked).toEqual(names(4, 8));
    expect(await lastRun()).toMatchObject({ done: 7, failed: 1, errorCode: 'passed_over' });

    behaviours.clear();
    library.wait(week);
    await step();
    expect(await lastRun()).toMatchObject({ errorCode: null });
  });
});

test('of two steps at the same moment one asks and the other does nothing', async () => {
  await addSeries(3);

  expect((await Promise.all([step(), step()])).sort()).toEqual([false, true]);

  expect(asked).toEqual(names(1, 3));
  expect(await lastRun()).toMatchObject({ done: 3 });
});

describe('a clock that goes backwards', () => {
  test('neither starts a run early nor keeps one from starting', async () => {
    await addSeries(1);
    await runToEnd();

    library.wait(-3 * day);
    expect(await step()).toBe(false);
    library.wait(-5 * day);
    expect(await step()).toBe(true);
    expect(asked).toHaveLength(2);
  });

  test('does not stop a run that is under way, or make old seasons new', async () => {
    await addSeries(6);
    for (const name of names(1, 6)) behaviours.set(name, [season(1), season(2)]);
    await step();
    library.wait(-30 * day);
    await runToEnd();

    expect(await lastRun()).toMatchObject({ done: 6 });
    expect(await newSeasons()).toEqual([]);
  });
});
