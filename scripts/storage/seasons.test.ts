import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import { acceptedIn, codesIn, createUseCases } from '#application/in-memory/use-cases.ts';
import type { JobState } from '#application/ports/jobs.ts';
import type { RefreshedSeries } from '#application/ports/seasons.ts';
import type { Season } from '#domain/season.ts';
import type { Stub } from '#domain/stub.ts';
import type { Title } from '#domain/title.ts';
import { createExamples, saveAll } from './examples.ts';
import {
  createD1Storage,
  createTestIds,
  openD1Storage,
  type Storage,
} from './storage-under-test.ts';

let d1: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  d1 = await openD1Storage();
}, 30_000);

afterAll(() => d1.close());

const implementations: [string, () => Promise<Storage>][] = [
  ['in memory', async () => createInMemoryStorage(createTestIds())],
  [
    'in D1',
    async () => {
      await d1.empty();
      return createD1Storage(d1.d1);
    },
  ],
];

const provider = 'tvmaze';
/** Where the owner is. */
const today = '2026-01-20';
const at = (day: string) => new Date(`${day}T09:00:00Z`);

const season = (number: number, values: Partial<Season> = {}): Season => ({
  number,
  name: null,
  episodeCount: null,
  premieredOn: null,
  ...values,
});

/** As a list has it, with no date of the owner's. */
const listed = (of: Season) => ({ ...of, localDate: null });

const state = (values: Partial<JobState> = {}): JobState => ({
  name: 'season_refresh',
  stepId: 'step 0',
  startedAt: at('2026-01-01'),
  finishedAt: null,
  position: null,
  stepsBegun: 0,
  done: 0,
  failed: 0,
  errorCode: null,
  ...values,
});

describe.each(implementations)('%s', (_name, create) => {
  let storage: Storage;
  let make: ReturnType<typeof createExamples>;
  let steps: number;

  beforeEach(async () => {
    storage = await create();
    make = createExamples();
    steps = 0;
    await storage.jobs.save(state(), null, at('2026-01-01'));
  });

  async function addSeries(
    externalId: string,
    values: { title?: Partial<Title>; stub?: Partial<Stub>; viewings?: [string, object][] } = {},
  ) {
    const title = make.title({
      kind: 'series',
      name: `Series ${externalId}`,
      externalIds: [{ provider, externalId }],
      ...values.title,
    });
    const stub = make.stub(title, values.stub);
    const viewings = (values.viewings ?? []).map(([logged, viewing]) =>
      make.viewing(stub, null, { seasonNumber: 1, createdAt: at(logged), ...viewing }),
    );
    await saveAll(storage.library, [make.creation({ title, stub, viewings })]);
    return { title, stub };
  }

  /** Saves what the catalogue said on a day, as the next step would. */
  async function refresh(day: string, ...refreshed: RefreshedSeries[]) {
    steps += 1;
    const saved = await storage.seasons.saveStep({
      provider,
      refreshed,
      seen: `step ${steps - 1}`,
      job: state({ stepId: `step ${steps}` }),
      now: at(day),
    });
    expect(saved).toBe(true);
  }

  const answer = (title: Title, ...seasons: Season[]): RefreshedSeries => ({
    titleId: title.id,
    externalId: title.externalIds[0]?.externalId ?? '',
    endYear: null,
    seasons,
  });

  const listNew = async (includeDropped = false, now = today) =>
    (await storage.seasons.listNew({ includeDropped, today: now }, { limit: 100 })).items.map(
      (item) => [item.title.name, item.season.number],
    );

  describe('the state of a job', () => {
    test('is replaced only by whoever has seen the latest', async () => {
      const { jobs } = storage;
      const next = state({ stepId: 'step 1', position: 'x', stepsBegun: 2, done: 3, failed: 1 });

      expect(await jobs.save(state({ stepId: 'late' }), null, at('2026-01-02'))).toBe(false);
      expect(await jobs.save(next, 'another', at('2026-01-02'))).toBe(false);
      expect(await jobs.find('season_refresh')).toEqual(state());
      expect(await jobs.save(next, 'step 0', at('2026-01-02'))).toBe(true);
      expect(await jobs.find('season_refresh')).toEqual(next);
    });

    test('goes to one of ten that start at the same moment', async () => {
      const saves = Array.from({ length: 10 }, (_, place) =>
        storage.jobs.save(state({ stepId: `rival ${place}` }), 'step 0', at('2026-01-02')),
      );

      expect((await Promise.all(saves)).filter(Boolean)).toHaveLength(1);
    });

    test('is shown as the last run, with an error if a step broke off', async () => {
      await storage.jobs.noteError('season_refresh', 'internal', at('2026-01-02'));

      expect(await storage.jobs.find('season_refresh')).toEqual(state({ errorCode: 'internal' }));
      expect(await storage.jobs.listRuns()).toEqual([
        {
          name: 'season_refresh',
          startedAt: at('2026-01-01'),
          finishedAt: null,
          done: 0,
          failed: 0,
          errorCode: 'internal',
        },
      ]);
    });
  });

  test('a job that has never run has no state, and no error to note', async () => {
    const { jobs } = await create();

    await jobs.noteError('season_refresh', 'internal', at('2026-01-02'));

    expect(await jobs.find('season_refresh')).toBeNull();
    expect(await jobs.listRuns()).toEqual([]);
  });

  describe('ongoing series', () => {
    const askedBefore = at('2025-10-01');
    const listOngoing = async (after: string | null = null, limit = 10) =>
      (await storage.seasons.listOngoing({ provider, after, year: 2026, askedBefore, limit })).map(
        ({ externalId }) => externalId,
      );

    test('are those on a stub, linked, not dropped, and over only if never asked about', async () => {
      await addSeries('1');
      await addSeries('2', { stub: { status: 'dropped' } });
      const over = await addSeries('3', { title: { endYear: 2026 } });
      await addSeries('4', { title: { endYear: 2027 }, stub: { status: 'want' } });
      await addSeries('5', { title: { externalIds: [{ provider: 'imdb', externalId: 'tt5' }] } });
      await addSeries('6', { title: { kind: 'film' } });
      const noStub = make.title({
        kind: 'series',
        externalIds: [{ provider, externalId: '7' }],
      });
      await saveAll(storage.library, [make.creation({ title: noStub })]);
      const twice = ['9', '8'].map((externalId) => ({ provider, externalId }));
      await addSeries('8', { title: { externalIds: twice } });

      expect(await listOngoing()).toEqual(['1', '3', '4', '8']);
      await refresh('2020-01-01', answer(over.title));
      expect(await listOngoing()).toEqual(['1', '4', '8']);
      const relinked = { ...over.title, externalIds: [{ provider, externalId: '3b' }] };
      await saveAll(storage.library, [{ changes: [make.change('title', over.title, relinked)] }]);
      expect(await listOngoing()).toEqual(['1', '3b', '4', '8']);
    });

    test('come in an order that can be taken up again', async () => {
      const added = [await addSeries('3'), await addSeries('1'), await addSeries('2')];

      expect(await listOngoing(null, 2)).toEqual(['3', '1']);
      expect(await listOngoing(added[1]?.title.id)).toEqual(['2']);
      expect(await listOngoing(added[2]?.title.id)).toEqual([]);
    });

    test('include one that is over if it was last asked about long ago', async () => {
      const { title } = await addSeries('1');
      const { title: ended } = await addSeries('2', { title: { endYear: 2020 } });
      const over = [title, ended].map((each) => ({ ...answer(each), endYear: 2020 }));
      await refresh('2025-10-02', ...over);
      expect(await listOngoing()).toEqual([]);
      await refresh('2025-10-01', ...over);
      // The end year of the title itself is the owner's, and stands.
      expect(await listOngoing()).toEqual(['1']);
    });

    test('include one again as soon as the catalogue no longer says that it is over', async () => {
      const { title } = await addSeries('1');
      await refresh('2026-01-02', { ...answer(title), endYear: 2020 });
      expect(await listOngoing()).toEqual([]);

      await refresh('2026-01-03', answer(title));
      expect(await listOngoing()).toEqual(['1']);
    });

    test('are left alone once the catalogue says that they are over, unless linked anew', async () => {
      const { title } = await addSeries('1');
      const { title: later } = await addSeries('2');
      await refresh(
        '2026-01-02',
        { ...answer(title), endYear: 2026 },
        { ...answer(later), endYear: 2027 },
      );
      expect(await listOngoing()).toEqual(['2']);

      const relinked = { ...title, externalIds: [{ provider, externalId: '5' }] };
      await saveAll(storage.library, [{ changes: [make.change('title', title, relinked)] }]);
      expect(await listOngoing()).toEqual(['5', '2']);
    });
  });

  describe('series that were never asked about', () => {
    const listUnasked = async (after: string | null = null, limit = 10) => {
      const found = await storage.seasons.listUnasked({ provider, after, limit });
      return { ...found, series: found.series.map(({ externalId }) => externalId) };
    };
    const lastChange = async () =>
      (await storage.changeLog.listChanges({}, { limit: 1 })).items[0]?.id;

    test('are found by the changes to them, whether over or not, and not once they were asked', async () => {
      expect(await listUnasked()).toEqual({ series: [], through: null });
      const { title } = await addSeries('1');
      await addSeries('2', { stub: { status: 'dropped' } });
      await addSeries('3', { title: { endYear: 1999 } });
      await addSeries('4', { title: { externalIds: [] } });
      await addSeries('5', { title: { kind: 'film' } });
      const noStub = make.title({ kind: 'series', externalIds: [{ provider, externalId: '6' }] });
      await saveAll(storage.library, [make.creation({ title: noStub })]);

      expect(await listUnasked()).toEqual({ series: ['1', '3'], through: await lastChange() });
      await refresh('2026-01-02', answer(title));
      expect((await listUnasked()).series).toEqual(['3']);

      const seen = await lastChange();
      await saveAll(storage.library, [make.creation({ stub: make.stub(noStub) })]);
      expect((await listUnasked(seen)).series).toEqual(['6']);
      const relinked = { ...title, externalIds: [{ provider, externalId: '9' }] };
      await saveAll(storage.library, [{ changes: [make.change('title', title, relinked)] }]);
      expect((await listUnasked(seen)).series).toEqual(['6', '9']);
      expect(await listUnasked(await lastChange())).toEqual({ series: [], through: null });
    });

    test('come once each, by their last change, and can be taken up again', async () => {
      const added = [await addSeries('1'), await addSeries('2'), await addSeries('3')];
      const first = added[0];
      if (!first) throw new Error('There is no series');
      const { change } = make.edit(first.stub, { rating: 5 });
      await saveAll(storage.library, [{ changes: [change] }]);

      const { series } = await storage.seasons.listUnasked({ provider, after: null, limit: 2 });
      expect(series.map(({ externalId }) => externalId)).toEqual(['2', '3']);
      expect((await listUnasked(series.at(-1)?.changeId)).series).toEqual(['1']);
    });

    test('are looked for in a part of the changes at a time', async () => {
      const viewings = Array.from({ length: 600 }, (): [string, object] => ['2026-01-01', {}]);
      await addSeries('1', { viewings });
      await addSeries('2');

      const first = await listUnasked();
      expect(first.series).toEqual(['1']);
      expect(first.through).not.toBe(await lastChange());
      expect(await listUnasked(first.through)).toEqual({
        series: ['2'],
        through: await lastChange(),
      });
    });
  });

  describe('the seasons of one series', () => {
    const seen = { seasonNumber: 2, watchedOn: '2025-05-20', datePrecision: 'day' };

    test('come in order, each said to be new or not as the list of new ones has it', async () => {
      const { title } = await addSeries('1', {
        stub: { status: 'dropped' },
        viewings: [['2025-06-01', seen]],
      });
      const { title: other } = await addSeries('2', { viewings: [['2025-06-01', seen]] });
      const later = season(3, { premieredOn: '2025-07-01', name: 'Winter', episodeCount: 6 });
      await refresh(
        '2026-01-02',
        answer(title, later, season(1), season(2, { premieredOn: '2025-05-21' })),
        answer(other, season(4, { premieredOn: '2025-07-01' })),
      );

      expect(await storage.seasons.findSeasons(title.id, today)).toEqual([
        { ...listed(season(1)), isNew: false },
        { ...listed(season(2, { premieredOn: '2025-05-21' })), isNew: false },
        { ...listed(later), isNew: true },
      ]);
    });

    test('are none if the catalogue was never asked', async () => {
      const { title } = await addSeries('1');

      expect(await storage.seasons.findSeasons(title.id, today)).toEqual([]);
    });

    test('are not new where nothing was watched', async () => {
      const { title } = await addSeries('1');
      await refresh('2026-01-02', answer(title, season(1, { premieredOn: '2025-07-01' })));

      expect(await storage.seasons.findSeasons(title.id, today)).toEqual([
        { ...season(1, { premieredOn: '2025-07-01' }), localDate: null, isNew: false },
      ]);
    });
  });

  describe('new seasons', () => {
    test('come with the stock that the owner gave the stub', async () => {
      const { title } = await addSeries('1', {
        stub: { colour: 4 },
        viewings: [['2025-05-20', { watchedOn: '2025-05-20', datePrecision: 'day' }]],
      });
      await refresh('2026-01-02', answer(title, season(2, { premieredOn: '2027-02-01' })));

      const { items } = await storage.seasons.listNew(
        { includeDropped: false, today },
        { limit: 10 },
      );
      expect(items).toMatchObject([{ colour: 4 }]);
    });

    test('premiered after the owner last watched, or are still to come', async () => {
      const { title } = await addSeries('1', {
        viewings: [
          ['2025-06-01', { watchedOn: '2025-05-20', datePrecision: 'day', seasonNumber: 2 }],
          ['2025-06-01', { watchedOn: '2024-01-01', datePrecision: 'day', seasonNumber: 1 }],
        ],
      });
      await refresh(
        '2026-01-02',
        answer(
          title,
          season(1, { premieredOn: '2020-01-01' }),
          season(2, { premieredOn: '2025-05-21' }),
          season(3, { premieredOn: '2025-05-20' }),
          season(4, { premieredOn: '2025-05-21', name: 'Winter', episodeCount: 6 }),
          season(5, { premieredOn: '2027-02-01' }),
          season(6),
        ),
      );

      const { items } = await storage.seasons.listNew(
        { includeDropped: false, today },
        { limit: 10 },
      );
      expect(items).toEqual([
        { title, colour: null, season: listed(season(5, { premieredOn: '2027-02-01' })) },
        {
          title,
          colour: null,
          season: listed(season(4, { premieredOn: '2025-05-21', name: 'Winter', episodeCount: 6 })),
        },
      ]);
    });

    test.each<[string, [string, object][]]>([
      ['season 1 again', [['2026-01-01', { watchedOn: '2025-12-30', datePrecision: 'day' }]]],
      ['season 1 at some time', [['2026-01-01', { seasonNumber: 1 }]]],
      [
        'a special',
        [['2026-01-01', { seasonNumber: 0, watchedOn: '2025-12-30', datePrecision: 'day' }]],
      ],
      [
        'season 2 again',
        [['2026-01-01', { seasonNumber: 2, watchedOn: '2025-12-30', datePrecision: 'day' }]],
      ],
    ])('stay new after %s', async (_what, later) => {
      const second = { seasonNumber: 2, watchedOn: '2025-01-15', datePrecision: 'day' };
      const { title } = await addSeries('1', { viewings: [['2025-01-15', second], ...later] });
      await refresh('2026-01-02', answer(title, season(3, { premieredOn: '2025-06-01' })));

      expect(await listNew()).toEqual([['Series 1', 3]]);
    });

    test('come after the highest that was watched, though a lower one was skipped', async () => {
      const third = { seasonNumber: 3, watchedOn: '2025-01-15', datePrecision: 'day' };
      const { title } = await addSeries('1', { viewings: [['2025-01-15', third]] });
      await refresh('2026-01-02', answer(title, season(1), season(3)));
      const late = { premieredOn: '2026-05-01' };
      await refresh('2026-01-09', answer(title, season(1, late), season(2), season(4)));

      expect(await listNew()).toEqual([['Series 1', 4]]);
    });

    test('do not include one that was already there when the last was watched', async () => {
      const second = { seasonNumber: 2, watchedOn: '2025-07-15', datePrecision: 'day' };
      const { title } = await addSeries('1', { viewings: [['2025-07-15', second]] });
      await refresh('2026-01-02', answer(title, season(3, { premieredOn: '2025-06-01' })));

      expect(await listNew()).toEqual([]);
    });

    test('are none for a series of which only a special was watched', async () => {
      const special = { seasonNumber: 0, watchedOn: '2025-01-15', datePrecision: 'day' };
      const { title } = await addSeries('1', { viewings: [['2025-01-15', special]] });
      await refresh('2026-01-02', answer(title, season(1, { premieredOn: '2025-06-01' })));

      expect(await listNew()).toEqual([]);
    });

    test('with no date are new once they were announced after the first look', async () => {
      const { title } = await addSeries('1', {
        viewings: [['2026-01-10', { watchedOn: '2026-01-10', datePrecision: 'day' }]],
      });
      await refresh('2026-01-02', answer(title, season(1), season(2)));
      await refresh('2026-01-10', answer(title, season(3)));
      expect(await listNew()).toEqual([]);
      await refresh('2026-01-11', answer(title, season(4)));
      expect(await listNew()).toEqual([['Series 1', 4]]);

      // Once it has a date, that decides.
      await refresh('2026-01-18', answer(title, season(4, { premieredOn: '2026-01-05' })));
      expect(await listNew()).toEqual([]);
    });

    test.each([
      ['month', '2025-02-01', '2025-06-01', '2025-02-28'],
      ['month', '2024-02-01', '2025-06-01', '2024-02-29'],
      ['month', '2025-12-01', '2026-06-01', '2025-12-31'],
      ['month', '2025-06-01', '2025-06-09', '2025-06-09'],
      ['year', '2024-01-01', '2025-06-01', '2024-12-31'],
      ['year', '2025-01-01', '2025-06-01', '2025-06-01'],
    ])(
      'after a %s of %s logged on %s start after %s',
      async (datePrecision, watchedOn, logged, last) => {
        const { title } = await addSeries('1', {
          viewings: [[logged, { watchedOn, datePrecision }]],
        });
        const next = new Date(at(last).getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        await refresh(
          '2026-01-02',
          answer(title, season(2, { premieredOn: last }), season(3, { premieredOn: next })),
        );

        expect(await listNew()).toEqual([['Series 1', 3]]);
      },
    );

    describe('after a viewing with no date', () => {
      const undated = (logged: string, more: object = {}): [string, object] => [logged, more];
      const around = [
        season(2, { premieredOn: '2025-01-20' }),
        season(3, { premieredOn: '2025-01-21' }),
        season(4, { premieredOn: '2027-02-01' }),
      ];

      test('are those of the last twelve months and those still to come', async () => {
        // Logged after season 3 came, which says nothing of when it was watched.
        const { title } = await addSeries('1', { viewings: [undated('2026-01-02')] });
        await refresh('2026-01-02', answer(title, ...around));

        expect(await listNew()).toEqual([
          ['Series 1', 4],
          ['Series 1', 3],
        ]);
        const found = await storage.seasons.findSeasons(title.id, today);
        expect(found.map(({ isNew }) => isNew)).toEqual([false, true, true]);
        expect(await listNew(false, '2026-01-21')).toEqual([['Series 1', 4]]);
      });

      test('stay new if they came after it was logged, however long ago that is', async () => {
        const { title } = await addSeries('1', { viewings: [undated('2025-01-19')] });
        await refresh('2026-01-02', answer(title, ...around));

        expect(await listNew(false, '2030-01-01')).toHaveLength(3);
      });

      test('are not hidden by a dated viewing of the same season', async () => {
        const again = { watchedOn: '2026-01-10', datePrecision: 'day' };
        const { title } = await addSeries('1', {
          viewings: [undated('2026-01-02'), ['2026-01-10', again]],
        });
        await refresh('2026-01-02', answer(title, ...around));

        expect(await listNew()).toHaveLength(2);
      });

      test('keep to the date of the highest season if only a lower one has none', async () => {
        const second = { seasonNumber: 2, watchedOn: '2026-01-10', datePrecision: 'day' };
        const { title } = await addSeries('1', {
          viewings: [undated('2026-01-02'), ['2026-01-10', second]],
        });
        await refresh('2026-01-02', answer(title, ...around));

        expect(await listNew()).toEqual([['Series 1', 4]]);
      });
    });

    describe('of a series with no viewing of a numbered season', () => {
      const change = (day: string, before: Stub | null, after: Stub | null) => ({
        ...make.change('stub', before, after),
        createdAt: at(day),
      });
      const write = (each: ReturnType<typeof change>, ...undoes: string[]) =>
        saveAll(storage.library, [{ changes: [each], ...(undoes.length > 0 && { undoes }) }]);

      /** A series put on a stub on a day, with a season for each premiere, numbered from 1. */
      async function record(day: string, values: Partial<Stub>, ...premieres: string[]) {
        const title = make.title({
          kind: 'series',
          name: 'Harbour Clocks',
          externalIds: [{ provider, externalId: '7' }],
        });
        // Made and edited at other times than the one that counts.
        const stub = make.stub(title, { createdAt: at('2020-01-01'), ...values });
        const first = change(day, null, stub);
        await saveAll(storage.library, [{ changes: [make.change('title', null, title), first] }]);
        const own = premieres.map((premieredOn, place) => season(place + 1, { premieredOn }));
        await refresh('2026-01-02', answer(title, ...own));
        return { title, stub, first };
      }
      const numbers = async (includeDropped = false) =>
        (await listNew(includeDropped)).map(([, number]) => number);

      test.each(['watched', 'watching', 'paused'] as const)(
        'are those that come after the day it was recorded as %s, and none that was out',
        async (status) => {
          const { title } = await record(
            '2025-03-01',
            { status, rating: 8 },
            ...['2024-01-01', '2025-02-28', '2025-03-01', '2025-03-02', '2026-09-01'],
          );

          expect(await numbers()).toEqual([5, 4]);
          const found = await storage.seasons.findSeasons(title.id, today);
          expect(found.map(({ isNew }) => isNew)).toEqual([false, false, false, true, true]);
        },
      );

      test.each(['want', 'dropped'] as const)('are none if it is %s', async (status) => {
        const { title } = await record('2025-03-01', { status }, '2024-01-01', '2026-09-01');

        expect(await numbers(true)).toEqual([]);
        const found = await storage.seasons.findSeasons(title.id, today);
        expect(found.some(({ isNew }) => isNew)).toBe(false);
      });

      test('count from the day it left the watchlist, and an edited review moves nothing', async () => {
        const { stub } = await record(
          '2024-03-01',
          { status: 'want' },
          ...['2024-06-01', '2025-06-01', '2025-10-01'],
        );
        const { after: seen } = make.edit(stub, { status: 'watched', rating: 7 });
        await write(change('2025-03-01', stub, seen));
        expect(await numbers()).toEqual([3, 2]);

        const { after: edited } = make.edit(seen, { reaction: 'Better the second time' });
        await write(change('2025-12-01', seen, edited));
        const { after: paused } = make.edit(edited, { status: 'paused' });
        await write(change('2025-12-02', edited, paused));
        expect(await numbers()).toEqual([3, 2]);
      });

      test('do not count from a change of status that was undone', async () => {
        const { stub } = await record('2024-03-01', { status: 'want' }, '2025-06-01', '2025-10-01');
        const { after: seen } = make.edit(stub, { status: 'watched' });
        const mistake = change('2025-03-01', stub, seen);
        await write(mistake);
        expect(await numbers()).toEqual([2, 1]);

        const { after: back } = make.edit(seen, { status: 'want' });
        await write(change('2025-03-02', seen, back), mistake.id);
        expect(await numbers()).toEqual([]);

        const { after: again } = make.edit(back, { status: 'watched' });
        await write(change('2025-08-01', back, again));
        expect(await numbers()).toEqual([2]);
      });

      test('follow the viewings from the first one of a numbered season on', async () => {
        const { stub } = await record(
          '2024-03-01',
          { status: 'watched' },
          ...['2024-01-01', '2024-06-01', '2025-10-01'],
        );
        expect(await numbers()).toEqual([3, 2]);

        const second = make.viewing(stub, '2025-01-01', { seasonNumber: 2 });
        await saveAll(storage.library, [
          { changes: [make.edit(stub, {}).change, make.change('viewing', null, second)] },
        ]);
        expect(await numbers()).toEqual([3]);
      });

      test('are none if only a special was watched', async () => {
        const { stub } = await record('2024-03-01', { status: 'watching' }, '2025-10-01');
        const special = make.viewing(stub, '2025-01-01', { seasonNumber: 0 });
        await saveAll(storage.library, [
          { changes: [make.edit(stub, {}).change, make.change('viewing', null, special)] },
        ]);

        expect(await numbers()).toEqual([]);
      });

      test('are never specials', async () => {
        const { title } = await record('2024-03-01', { status: 'watched' }, '2025-10-01');
        await refresh('2026-01-03', answer(title, season(0, { premieredOn: '2025-12-25' })));

        expect(await numbers()).toEqual([1]);
      });
    });

    test('are only of series that were watched, and of dropped ones if asked', async () => {
      const viewings: [string, object][] = [['2025-06-01', {}]];
      const watched = await addSeries('1', { viewings });
      const dropped = await addSeries('2', { viewings, stub: { status: 'dropped' } });
      const unwatched = await addSeries('3', { stub: { status: 'want' } });
      const next = season(2, { premieredOn: '2026-01-01' });
      await refresh(
        '2026-01-02',
        ...[watched, dropped, unwatched].map(({ title }) => answer(title, next)),
      );

      expect(await listNew()).toEqual([['Series 1', 2]]);
      expect(await listNew(true)).toEqual([
        ['Series 2', 2],
        ['Series 1', 2],
      ]);
    });

    test('come newest first, in pages that do not overlap', async () => {
      const days = ['2026-03-01', '2026-02-01', '2026-03-01', '2026-01-05', '2026-02-01'];
      for (const [place, premieredOn] of days.entries()) {
        const { title } = await addSeries(`${place}`, { viewings: [['2025-06-01', {}]] });
        await refresh('2026-01-02', answer(title, season(2, { premieredOn })));
      }
      const found: string[] = [];
      let after: Parameters<Storage['seasons']['listNew']>[1]['after'];
      do {
        const page = await storage.seasons.listNew(
          { includeDropped: false, today },
          { limit: 2, after },
        );
        found.push(...page.items.map(({ title }) => title.name));
        after = page.next ?? undefined;
      } while (after);

      expect(found).toEqual(['Series 2', 'Series 0', 'Series 4', 'Series 1', 'Series 3']);
    });
  });

  describe('a refresh', () => {
    const viewings: [string, object][] = [['2025-06-01', {}]];
    const known = season(2, { name: 'Winter', episodeCount: 6, premieredOn: '2026-02-01' });
    const seasonsOf = async () =>
      (await storage.seasons.listNew({ includeDropped: true, today }, { limit: 100 })).items.map(
        (item) => item.season,
      );

    test('never removes a season or blanks what is known of one, and does correct it', async () => {
      const { title } = await addSeries('1', { viewings });
      await refresh('2026-01-02', answer(title, known));

      await refresh('2026-01-09', answer(title, season(2)));
      expect(await seasonsOf()).toEqual([listed(known)]);
      await refresh('2026-01-16', answer(title));
      expect(await seasonsOf()).toEqual([listed(known)]);
      await refresh(
        '2026-01-23',
        answer(title, season(2, { premieredOn: '2026-05-01', episodeCount: 8 })),
      );
      expect(await seasonsOf()).toEqual([
        listed({ ...known, premieredOn: '2026-05-01', episodeCount: 8 }),
      ]);
    });

    test('that renumbers old seasons makes none of them new', async () => {
      const { title } = await addSeries('1', { viewings });
      const old = { premieredOn: '2019-01-01' };
      const next = { premieredOn: '2026-02-01' };
      await refresh('2026-01-02', answer(title, season(2019, old)));
      await refresh('2026-01-09', answer(title, season(2, old), season(3, next)));

      expect(await listNew()).toEqual([['Series 1', 3]]);
    });

    test('starts anew when the series is linked to another record', async () => {
      const { title } = await addSeries('1', { viewings });
      await refresh('2026-01-02', answer(title, known, season(3)));
      const relinked = { ...title, externalIds: [{ provider, externalId: '9' }] };
      await saveAll(storage.library, [{ changes: [make.change('title', title, relinked)] }]);
      // What the wrong record said is not shown any more.
      expect(await seasonsOf()).toEqual([]);

      // Too late, as the answer is about the record that was unlinked.
      await refresh('2026-01-03', answer(title, season(8, { premieredOn: '2026-08-01' })));
      expect(await seasonsOf()).toEqual([]);
      await refresh('2026-01-09', answer(relinked, season(4, { premieredOn: '2026-04-01' })));
      expect(await seasonsOf()).toEqual([listed(season(4, { premieredOn: '2026-04-01' }))]);
    });

    test('passes over a title that has gone, and saves the rest', async () => {
      const gone = make.title({ kind: 'series', externalIds: [{ provider, externalId: '8' }] });
      const { title } = await addSeries('1', { viewings });

      await refresh('2026-01-02', answer(gone, known), answer(title, known));

      expect(await listNew()).toEqual([['Series 1', 2]]);
    });

    test('saves nothing if another step was there first', async () => {
      const { title } = await addSeries('1', { viewings });
      await storage.jobs.save(state({ stepId: 'rival' }), 'step 0', at('2026-01-02'));

      const saved = await storage.seasons.saveStep({
        provider,
        refreshed: [answer(title, known)],
        seen: 'step 0',
        job: state({ stepId: 'step 1', done: 1 }),
        now: at('2026-01-02'),
      });

      expect(saved).toBe(false);
      expect(await storage.jobs.find('season_refresh')).toEqual(state({ stepId: 'rival' }));
      expect(await seasonsOf()).toEqual([]);
    });

    test('leaves no trace in the library or the audit trail', async () => {
      const { title } = await addSeries('1', { viewings });
      const before = await storage.library.findEntries([title.id]);
      const changes = await storage.changeLog.listChanges({}, { limit: 100 });

      await refresh('2026-01-02', { ...answer(title, known), endYear: 2030 });

      expect(await storage.library.findEntries([title.id])).toEqual(before);
      expect(await storage.changeLog.listChanges({}, { limit: 100 })).toEqual(changes);
    });
  });

  describe('a series that was asked about and not answered for', () => {
    const viewings: [string, object][] = [['2025-06-01', {}]];

    async function unanswered(day: string, title: Title) {
      steps += 1;
      const { titleId, externalId } = answer(title);
      await storage.seasons.saveStep({
        provider,
        refreshed: [],
        unanswered: [{ titleId, externalId }],
        seen: `step ${steps - 1}`,
        job: state({ stepId: `step ${steps}` }),
        now: at(day),
      });
    }
    const ongoing = async (askedBefore = '2025-10-01') =>
      (
        await storage.seasons.listOngoing({
          provider,
          after: null,
          year: 2026,
          askedBefore: at(askedBefore),
          limit: 10,
        })
      ).map(({ externalId }) => externalId);

    test('is left alone if it is over, and asked about again if not', async () => {
      const over = await addSeries('1', { title: { endYear: 2025 }, viewings });
      const running = await addSeries('2', { viewings });

      await unanswered('2026-01-02', over.title);
      await unanswered('2026-01-02', running.title);

      expect(await ongoing()).toEqual(['2']);
    });

    test('keeps what is known of it, and rests again if the catalogue said it was over', async () => {
      const { title } = await addSeries('1', { viewings });
      const known = season(2, { premieredOn: '2026-01-01' });
      await refresh('2025-07-01', { ...answer(title, known), endYear: 2025 });

      await unanswered('2026-01-02', title);

      expect(await ongoing()).toEqual([]);
      expect(await listNew()).toEqual([['Series 1', 2]]);
      expect(await ongoing('2026-01-03')).toEqual(['1']);
    });

    test('takes its first answer as the first, whenever that comes', async () => {
      const { title } = await addSeries('1', { viewings });
      await unanswered('2026-01-02', title);

      await refresh('2026-01-09', answer(title, season(2)));
      // It was there when the seasons were first had, so nothing says that it is new.
      expect(await listNew()).toEqual([]);
      await refresh('2026-01-16', answer(title, season(2), season(3)));
      expect(await listNew()).toEqual([['Series 1', 3]]);
    });

    test('loses the seasons of another record that it was linked to before', async () => {
      const { title } = await addSeries('1', { title: { endYear: 2025 }, viewings });
      await refresh('2026-01-02', answer(title, season(2)));
      const relinked = { ...title, externalIds: [{ provider, externalId: '9' }] };
      await saveAll(storage.library, [{ changes: [make.change('title', title, relinked)] }]);

      await unanswered('2026-01-03', relinked);

      expect(await ongoing()).toEqual([]);
      expect(await storage.seasons.findSeasons(title.id, today)).toEqual([]);
    });
  });

  test('undoing an undo records a series as seen on the day of that undo', async () => {
    const { title } = await addSeries('1', { stub: { status: 'want' } });
    await refresh('2025-01-02', answer(title, season(1, { premieredOn: '2025-06-01' })));
    let now = at('2025-02-01');
    const app = createUseCases({
      ...storage,
      newId: createTestIds(),
      now: () => now,
      hash: async (text) => text,
      configuredTimeZone: 'UTC',
    });
    const seen = acceptedIn(await app.update([{ titleId: title.id, status: 'watching' }]));
    expect(await listNew()).toEqual([['Series 1', 1]]);

    now = at('2025-07-01');
    const undone = acceptedIn(await app.undoWrite(seen.writeId));
    acceptedIn(await app.undoWrite(undone.writeId));

    // The season was out by then.
    expect(await listNew()).toEqual([]);
  });

  test('deleting a title deletes its seasons and no others, and a title that returns has none', async () => {
    const viewings: [string, object][] = [['2025-06-01', {}]];
    const { title: kept } = await addSeries('2', { viewings });
    const title = make.title({ kind: 'series', externalIds: [{ provider, externalId: '1' }] });
    await saveAll(storage.library, [make.creation({ title })]);
    const next = season(2, { premieredOn: '2026-02-01' });
    await refresh('2026-01-02', answer(title, next), answer(kept, next));

    await saveAll(storage.library, [{ changes: [make.change('title', title, null)] }]);
    await saveAll(storage.library, [make.creation({ title })]);
    const stub = make.stub(title);
    const viewing = make.viewing(stub, '2025-06-01', { seasonNumber: 1 });
    await saveAll(storage.library, [make.creation({ stub, viewings: [viewing] })]);
    expect(await listNew()).toEqual([['Series 2', 2]]);

    await refresh('2026-01-09', answer(title, next));
    expect(await listNew()).toHaveLength(2);
  });

  test('undoing what added a series deletes it with its seasons, and that can be undone', async () => {
    let time = Date.UTC(2026, 11, 24);
    const { library, changeLog } = storage;
    const actor = createUseCases({
      ...storage,
      newId: make.newId,
      now: () => new Date(time),
      hash: async (text) => text,
      configuredTimeZone: 'UTC',
    });
    const lastChange = async () => {
      time += 60_000;
      return (await changeLog.listChanges({}, { limit: 1 })).items[0]?.id ?? '';
    };
    const { title } = acceptedIn(await actor.add({ kind: 'series', name: 'Orchard Street' }));
    if (!title) throw new Error('There is no title');
    const added = await lastChange();
    const linked = { ...title, externalIds: [{ provider, externalId: '1' }] };
    await saveAll(library, [{ changes: [make.change('title', title, linked)] }]);
    const next = season(2, { premieredOn: '2027-02-01' });
    await refresh('2026-12-24', answer(linked, next));

    expect(codesIn(await actor.undo(await lastChange()))).toEqual(['saved']);
    expect(codesIn(await actor.undo(added))).toEqual(['saved']);
    expect(await library.findEntries([title.id])).toEqual([null]);
    expect(codesIn(await actor.undo(await lastChange()))).toEqual(['saved']);
    expect(await library.findEntries([title.id])).toMatchObject([{ title }]);
  });
});
