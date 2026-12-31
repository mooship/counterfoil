import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { findMissingRecords, TITLES_PER_STEP } from '#application/find-missing-records.ts';
import { MAX_TITLES_READ } from '#application/ports/library.ts';
import { runNextJob } from '#application/run-next-job.ts';
import { undoChange } from '#application/undo-change.ts';
import { FIND_RECORD } from '#domain/change.ts';
import { createFakeClock } from '#infrastructure/catalogue/fake-clock.ts';
import { createFakeWikidata, type Fact } from '#infrastructure/catalogue/fake-wikidata.ts';
import { createWikidataCatalogue } from '#infrastructure/catalogue/wikidata.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

const QUERY_LIMIT = 50;
const { signal } = new AbortController();
const now = () => new Date(Date.UTC(2026, 11, 28));

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

beforeEach(() => local.empty());

/** Series as TVmaze alone gave them, and for each an item of Wikidata that holds its IDs. */
async function addSeries(count: number) {
  const make = createExamples();
  const items: Record<string, Fact[]> = {};
  const titles = Array.from({ length: count }, (_, place) => {
    const ids = { imdb: `tt${9900000 + place}`, tvmaze: `${900000 + place}` };
    items[`Q${900000 + place}`] = [
      ['class', 'Q5398426'],
      ['label', `Lantern Bay ${place}`, 'en'],
      ['genre', 'drama'],
      ['imdb', ids.imdb],
      ['tvmaze', ids.tvmaze],
    ];
    return make.title({
      kind: 'series',
      name: `Lantern Bay ${place}`,
      source: 'tvmaze',
      externalIds: Object.entries(ids).map(([provider, externalId]) => ({ provider, externalId })),
    });
  });
  const { library } = createD1Storage(local.d1);
  await saveAll(
    library,
    titles.map((title) => make.creation({ title })),
  );
  return { titles, items };
}

function createJob(d1: D1Database, items: Record<string, Fact[]>) {
  const fake = createFakeWikidata(items);
  const catalogue = createWikidataCatalogue({
    fetch: fake.fetch,
    clock: createFakeClock().clock,
    contactUrl: 'https://owner.example/contact',
  });
  const storage = createD1Storage(d1);
  const ports = { ...storage, catalogue, newId: createTestIds(), now };
  return { ...storage, requests: fake.requests, step: () => findMissingRecords(ports, signal) };
}

test('a run takes two requests and well under 50 queries, and each title has one undo', async () => {
  const { titles, items } = await addSeries(TITLES_PER_STEP);
  const watched = watch(local.d1);
  const job = createJob(watched.d1, items);
  watched.ran.length = 0;

  await runNextJob([{ name: 'record_search', step: job.step }], { jobs: job.jobs, now });

  expect(job.requests).toHaveLength(2);
  expect(watched.ran.length).toBeLessThan(QUERY_LIMIT);
  const { items: changes } = await job.changeLog.listChanges({}, { limit: 100 });
  const found = changes.filter(({ operation }) => operation === FIND_RECORD);
  expect(found).toHaveLength(TITLES_PER_STEP);
  const [first] = await job.library.findEntries([titles[0]?.id ?? '']);
  expect(first?.title).toMatchObject({ source: 'wikidata+tvmaze', genres: ['drama'] });

  const hash = async (text: string) => text;
  const ports = { ...job, newId: createTestIds(), now, hash };
  const sender = { actor: 'owner', clientId: null, clientName: null, begunAt: now() } as const;
  for (const { id } of found) await undoChange(ports, { changeId: id }, sender);

  const entries = await job.library.findEntries(titles.map(({ id }) => id));
  expect(entries.map((entry) => entry?.title)).toEqual(titles);
  expect(await job.library.listUnrecorded({ after: null, limit: 10 })).toMatchObject({
    titleIds: [],
  });
});

test('only a title with an ID to look by, and no record yet, is looked for', async () => {
  const { titles } = await addSeries(1);
  const { library } = createD1Storage(local.d1);
  const make = createExamples();
  const tvmaze = { provider: 'tvmaze', externalId: '910000' };
  const others = [
    { source: 'wikidata', externalIds: [{ provider: 'wikidata', externalId: 'Q910001' }] },
    { source: 'wikidata+tvmaze', externalIds: [tvmaze] },
    { source: 'manual', externalIds: [] },
    { source: 'manual', externalIds: [{ provider: 'elsewhere', externalId: '1' }] },
  ];
  await saveAll(
    library,
    others.map((details, place) =>
      make.creation({
        title: make.title({
          ...details,
          kind: 'series',
          name: `Tin Meadow ${place}`,
          id: `01ffffff-ffff-7fff-bfff-00000000000${place}`,
        }),
      }),
    ),
  );

  const found = await library.listUnrecorded({ after: null, limit: 10 });

  expect(found.titleIds).toEqual(titles.map(({ id }) => id));
});

test('a record that was linked and undone is not looked for', async () => {
  const { titles } = await addSeries(1);
  const [before] = titles;
  if (!before) throw new Error('There is no title');
  const { library, changeLog } = createD1Storage(local.d1);
  const make = createExamples();
  const after = {
    ...before,
    source: 'wikidata+tvmaze',
    externalIds: [...before.externalIds, { provider: 'wikidata', externalId: 'Q900000' }],
  };
  const linked = make.change('title', before, after);
  const id = '01ffffff-ffff-7fff-bfff-fffffffffff0';
  await library.save([{ changes: [{ ...linked, id }] }]);
  const ports = { library, changeLog, taste: createD1Storage(local.d1).taste };
  const hash = async (text: string) => text;
  const sender = { actor: 'owner', clientId: null, clientName: null, begunAt: now() } as const;
  await undoChange({ ...ports, newId: createTestIds(), now, hash }, { changeId: id }, sender);

  const found = await library.listUnrecorded({ after: null, limit: 10 });

  expect((await library.findEntries([before.id]))[0]?.title).toEqual(before);
  expect(found.titleIds).toEqual([]);
});

test('after a refusal the next run is an hour away, by the time kept with the job', async () => {
  const { items } = await addSeries(1);
  const fake = createFakeWikidata(items);
  let time = now().getTime();
  let requests = 0;
  const catalogue = createWikidataCatalogue({
    fetch: async (url, init) => {
      requests += 1;
      return requests === 1 ? new Response('', { status: 403 }) : fake.fetch(url, init);
    },
    clock: createFakeClock().clock,
    contactUrl: 'https://owner.example/contact',
  });
  const storage = createD1Storage(local.d1);
  const ports = { ...storage, catalogue, newId: createTestIds(), now: () => new Date(time) };
  const step = () => findMissingRecords(ports, signal);

  expect(await step()).toBe(true);
  time += 50 * 60_000;
  expect(await step()).toBe(false);
  expect(requests).toBe(1);
  time += 10 * 60_000;
  expect(await step()).toBe(true);
  expect(await storage.jobs.listRuns()).toMatchObject([{ done: 1, failed: 0 }]);
});

test('titles are looked at a window at a time, by indexes', async () => {
  const { titles } = await addSeries(MAX_TITLES_READ + 1);
  const ids = titles.map(({ id }) => id).sort();
  const watched = watch(local.d1);
  const { library } = createD1Storage(watched.d1);

  expect(await library.listUnrecorded({ after: null, limit: 2 })).toEqual({
    titleIds: ids.slice(0, 2),
    through: ids[MAX_TITLES_READ - 1],
  });
  expect(watched.ran).toHaveLength(1);
  const [query] = watched.ran;
  const { results } = await local.d1
    .prepare(`EXPLAIN QUERY PLAN ${query?.sql}`)
    .bind(...(query?.values ?? []))
    .all<{ detail: string }>();
  // Only what came of the window, and no table.
  const scanned = results.map(({ detail }) => detail).filter((each) => /^SCAN \w+/.test(each));
  expect(scanned.filter((each) => /titles|title_external_ids|changes/.test(each))).toEqual([]);
  expect(await library.listUnrecorded({ after: ids.at(-1) ?? null, limit: 2 })).toEqual({
    titleIds: [],
    through: null,
  });
});
