import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { libraryRoutes } from '#api/library/routes.ts';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import {
  acceptedIn,
  createUseCases,
  giveSeasons,
  owner,
  refusedIn,
  seasonsTo,
} from '#application/in-memory/use-cases.ts';
import type { Season } from '#domain/season.ts';
import type { Status } from '#domain/status.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { getStubTool } from '#mcp/get-stub.ts';
import { getTasteProfileTool } from '#mcp/get-taste-profile.ts';
import { searchLibraryTool } from '#mcp/search-library.ts';
import type { McpPorts } from '#mcp/tool.ts';
import {
  createD1Storage,
  createTestIds,
  openD1Storage,
  type Storage,
} from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

let d1: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  d1 = await openD1Storage();
}, 30_000);

afterAll(() => d1.close());

const now = new Date('2026-12-28T12:00:00.000Z');
const app = {
  clientId: 'app',
  clientName: 'App',
  begunAt: new Date(0),
  scopes: ['library:read' as const],
};

function actorOn(storage: Storage) {
  const ports = {
    ...storage,
    newId: createTestIds(),
    now: () => now,
    hash: sha256,
    configuredTimeZone: 'UTC',
  };
  return { ...createUseCases(ports), ports };
}

const inMemory = async () => actorOn(createInMemoryStorage(createTestIds()));
const inD1 = async () => {
  await d1.empty();
  return actorOn(createD1Storage(d1.d1));
};

type Scenario = {
  name: string;
  isUpToDate: boolean;
  seasons?: readonly Season[];
  endYear?: number | null;
  titleEndYear?: number;
  watched?: number[];
  unfinished?: number[];
  status?: Status;
  asked?: Date;
  relinked?: boolean;
  /** The owner's own dates, by season. */
  local?: [number, string][];
};

const on = (number: number, premieredOn: string | null): Season => ({
  number,
  name: null,
  episodeCount: null,
  premieredOn,
});
const two = seasonsTo(2);
const both = { seasons: two, watched: [1, 2] };

const scenarios: Scenario[] = [
  { name: 'all seen', isUpToDate: true, ...both },
  { name: 'one to see', isUpToDate: false, seasons: two, watched: [1] },
  { name: 'picked up midway', isUpToDate: false, seasons: two, watched: [2] },
  { name: 'one not finished', isUpToDate: false, seasons: two, watched: [1], unfinished: [2] },
  {
    name: 'a season still due',
    isUpToDate: true,
    seasons: [...two, on(3, '2026-12-29'), on(4, null)],
    watched: [1, 2],
  },
  {
    name: 'a season due today',
    isUpToDate: false,
    seasons: [...two, on(3, '2026-12-28')],
    watched: [1, 2],
  },
  {
    name: 'an undated season before one that is out',
    isUpToDate: false,
    seasons: [on(1, null), on(2, '2020-01-01')],
    watched: [2],
  },
  {
    name: 'an undated season before one that the owner says is out',
    isUpToDate: false,
    seasons: [on(1, null), on(2, null)],
    watched: [2],
    local: [[2, '2020-01-01']],
  },
  {
    name: 'an undated season before one that the owner has put off',
    isUpToDate: true,
    seasons: [on(1, '2019-01-01'), on(2, null), on(3, '2020-01-01')],
    watched: [1, 3],
    local: [[3, '2027-01-01']],
  },
  {
    name: 'ended, with a season that the owner has still to get',
    isUpToDate: true,
    endYear: 2025,
    seasons: [...two, on(3, '2025-01-01')],
    watched: [1, 2],
    local: [[3, '2027-01-01']],
  },
  { name: 'nothing out yet', isUpToDate: false, seasons: [on(1, '2027-01-01')] },
  { name: 'ended', isUpToDate: false, endYear: 2025, ...both },
  { name: 'ended by its title', isUpToDate: false, titleEndYear: 2026, ...both },
  { name: 'ending later', isUpToDate: true, endYear: 2027, ...both },
  {
    name: 'in its last year with more to come',
    isUpToDate: true,
    endYear: 2026,
    seasons: [...two, on(3, '2027-01-01')],
    watched: [1, 2],
  },
  { name: 'paused', isUpToDate: false, status: 'paused', ...both },
  { name: 'dropped', isUpToDate: false, status: 'dropped', ...both },
  { name: 'watched', isUpToDate: false, status: 'watched', ...both },
  { name: 'an old list', isUpToDate: true, asked: new Date('2025-01-01'), ...both },
  { name: 'never asked', isUpToDate: false, watched: [1] },
  { name: 'linked to another record since', isUpToDate: false, relinked: true, ...both },
];

/** The ID of the title that was added. */
function idIn(added: Parameters<typeof acceptedIn>[0]) {
  const { title } = acceptedIn(added);
  if (!title) throw new Error('There is no title');
  return title.id;
}

async function arrange(actor: ReturnType<typeof actorOn>, scenario: Scenario) {
  const { ports } = actor;
  const { name, seasons, endYear = null, titleEndYear = null, asked = now } = scenario;
  const added = await actor.add(
    { kind: 'series', name, endYear: titleEndYear, isDifferent: true },
    owner,
  );
  const titleId = idIn(added);
  if (seasons) await giveSeasons(ports, titleId, seasons, { endYear, at: asked });
  const viewings = [
    ...(scenario.watched ?? []).map((seasonNumber) => ({ seasonNumber, completed: true })),
    ...(scenario.unfinished ?? []).map((seasonNumber) => ({ seasonNumber, completed: false })),
  ].map((viewing) => ({ titleId: titleId, ...viewing }));
  if (viewings.length > 0) await actor.log(viewings, owner);
  await actor.update([{ titleId: titleId, status: scenario.status ?? 'watching' }], owner);
  for (const [season, date] of scenario.local ?? []) {
    await actor.update([{ titleId, localSeasonDate: { season, date } }], owner);
  }
  if (scenario.relinked) {
    const [entry] = await ports.library.findEntries([titleId]);
    if (!entry) throw new Error('There is no title');
    const before = entry.title;
    const externalIds = [{ provider: 'tvmaze', externalId: 'another' }];
    const made = { id: ports.newId(), actor: 'owner', clientId: null, clientName: null } as const;
    const change = { ...made, operation: 'link_title', createdAt: now, entity: 'title' } as const;
    await ports.library.save([
      { changes: [{ ...change, before, after: { ...before, externalIds } }] },
    ]);
  }
  return titleId;
}

/** What each of the four that say whether a series is up to date says of the titles. */
async function saidBy(actor: ReturnType<typeof actorOn>, ids: readonly string[]) {
  const ports = actor.ports as unknown as McpPorts & Parameters<typeof libraryRoutes>[0];
  const routes = libraryRoutes(ports);
  const post = async (body: object) => {
    const response = await routes.request('/stubs/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return (await response.json()) as { items: { title: { id: string }; isUpToDate: boolean }[] };
  };
  // A page of the tool holds fewer than there are scenarios.
  const search = async (filter: object) => {
    type Found = { items: { titleId: string; isUpToDate: boolean }[]; next: string | null };
    const found: Found['items'] = [];
    let after: string | null = null;
    do {
      const sent = { ...filter, ...(after !== null && { after }) };
      const page = (await toolAnswer(actor, searchLibraryTool, sent)) as Found;
      found.push(...page.items);
      after = page.next;
    } while (after !== null);
    return found;
  };
  const listed = await post({ limit: 50 });
  const found = await search({ limit: 20 });
  const read = await Promise.all(
    ids.map(async (id) => {
      const title = (await (await routes.request(`/titles/${id}`)).json()) as object;
      const stub = (await toolAnswer(actor, getStubTool, { titleId: id })) as {
        isUpToDate: boolean;
      };
      return {
        title: (title as { isUpToDate: boolean }).isUpToDate,
        getStub: stub.isUpToDate,
        list: listed.items.find((item) => item.title.id === id)?.isUpToDate,
        searchLibrary: found.find((item) => item.titleId === id)?.isUpToDate,
      };
    }),
  );
  const filtered = async (isUpToDate: boolean) => ({
    list: (await post({ isUpToDate, limit: 50 })).items.map((item) => item.title.id).sort(),
    searchLibrary: (await search({ isUpToDate, limit: 20 })).map((item) => item.titleId).sort(),
  });
  return { read, yes: await filtered(true), no: await filtered(false) };
}

/** What a tool gives of its answer as data. */
async function toolAnswer(
  actor: ReturnType<typeof actorOn>,
  of: typeof searchLibraryTool | typeof getStubTool | typeof getTasteProfileTool,
  sent: object,
) {
  const signal = new AbortController().signal;
  const ports = actor.ports as unknown as McpPorts;
  const answer = await of.call(ports, { app, note: () => {} }, sent, signal);
  if (answer.isError) throw new Error(JSON.stringify(answer.content));
  return answer.structuredContent as object;
}

describe.each([
  ['in memory', inMemory],
  ['in D1', inD1],
])('%s', (_name, create) => {
  test('the title, the list of stubs, get_stub and search_library agree', async () => {
    const actor = await create();
    const ids: string[] = [];
    for (const scenario of scenarios) ids.push(await arrange(actor, scenario));

    const { read, yes, no } = await saidBy(actor, ids);

    for (const [index, { name, isUpToDate }] of scenarios.entries()) {
      const all = {
        title: isUpToDate,
        getStub: isUpToDate,
        list: isUpToDate,
        searchLibrary: isUpToDate,
      };
      expect([name, read[index]]).toEqual([name, all]);
    }
    const where = (wanted: boolean) =>
      ids.filter((_, index) => scenarios[index]?.isUpToDate === wanted).sort();
    expect(yes).toEqual({ list: where(true), searchLibrary: where(true) });
    expect(no).toEqual({ list: where(false), searchLibrary: where(false) });
    // Twenty-one series are written first, which takes a while in D1 with coverage counted.
  }, 30_000);

  test('a list that is asked about each week and gets no answer grows old', async () => {
    const actor = await create();
    const answered = { name: 'Gone quiet', isUpToDate: true, asked: daysAgo(21), ...both };
    const id = await arrange(actor, answered);

    for (const days of [14, 7, 0]) await askWithoutAnswer(actor, id, daysAgo(days));

    const list = await actor.ports.seasons.findList(id);
    expect(list.refresh?.answeredAt).toEqual(daysAgo(21));
    const finished = await actor.finish({ titleId: id, seasonNumber: 3 }, owner);
    expect(refusedIn(finished).code).toBe('seasons_old');
    const every = await actor.every({ titleId: id }, owner);
    expect(refusedIn(every).code).toBe('seasons_old');
  });

  test('assistants are told what an overall rating of a series came after', async () => {
    const actor = await create();
    const id = await arrange(actor, { name: 'Rated', isUpToDate: true, ...both });
    await actor.update([{ titleId: id, rating: 9 }], owner);

    const stub = await toolAnswer(actor, getStubTool, { titleId: id });
    const profile = await toolAnswer(actor, getTasteProfileTool, {});

    expect(stub).toMatchObject({ stub: { rating: 9, ratedAfterSeason: 2 } });
    expect(profile).toMatchObject({ liked: { items: [{ rating: 9, ratedAfterSeason: 2 }] } });
  });

  test('a filtered list is paged in order, without those that do not fit', async () => {
    const actor = await create();
    const ids: string[] = [];
    for (const scenario of scenarios.slice(0, 8)) ids.push(await arrange(actor, scenario));
    const list = (after?: Parameters<Storage['library']['listStubs']>[1]['after']) =>
      actor.ports.library.listStubs(
        { isUpToDate: false },
        { limit: 2, ...(after && { after }) },
        '2026-12-28',
      );

    const names: string[] = [];
    let page = await list();
    names.push(...page.items.map(({ title }) => title.name));
    while (page.next) {
      page = await list(page.next);
      names.push(...page.items.map(({ title }) => title.name));
    }

    const expected = scenarios.slice(0, 8).filter(({ isUpToDate }) => !isUpToDate);
    expect(names.sort()).toEqual(expected.map(({ name }) => name).sort());
  });
});

const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000);

type PageAfter = NonNullable<Parameters<Storage['library']['listStubs']>[1]['after']>;

/** A step of the weekly run that asked about the series and got nowhere. */
async function askWithoutAnswer(actor: ReturnType<typeof actorOn>, titleId: string, at: Date) {
  const { jobs, seasons, newId } = actor.ports;
  const job = await jobs.find('season_refresh');
  if (!job) throw new Error('There is no job');
  const saved = await seasons.saveStep({
    provider: 'tvmaze',
    refreshed: [],
    unanswered: [{ titleId, externalId: titleId }],
    job: { ...job, stepId: newId() },
    seen: job.stepId,
    now: at,
  });
  if (!saved) throw new Error('The step was not saved');
}

/** Takes the field out of what was recorded, which the append-only trigger forbids otherwise. */
async function asWrittenBefore() {
  const triggers = await d1.d1
    .prepare(`select name, sql from sqlite_master where type = 'trigger' and tbl_name = 'changes'`)
    .all<{ name: string; sql: string }>();
  for (const { name } of triggers.results) await d1.d1.prepare(`drop trigger ${name}`).run();
  await d1.d1
    .prepare(`update changes set
      before = json_remove(before, '$.ratedAfterSeason', '$.localSeasonDates'),
      after = json_remove(after, '$.ratedAfterSeason', '$.localSeasonDates')
      where entity = 'stub'`)
    .run();
  for (const trigger of triggers.results) await d1.d1.prepare(trigger.sql).run();
}

describe('a change that was recorded before the column was added', () => {
  test('can still be read and undone', async () => {
    const actor = await inD1();
    const added = await actor.add({ kind: 'series', name: 'Salt Road' }, owner);
    const titleId = idIn(added);
    await actor.update([{ titleId, status: 'watching', rating: 6 }], owner);
    const written = await actor.update([{ titleId, rating: 7 }], owner);
    await asWrittenBefore();

    const undone = await actor.undoWrite(acceptedIn(written).writeId, owner);

    expect(acceptedIn(undone).stub).toMatchObject({ rating: 6, ratedAfterSeason: null });
  });
});

describe('a row from before the time of an answer was kept', () => {
  test('counts from when it was last asked, and grows old from there', async () => {
    const actor = await inD1();
    const answered = { name: 'Older', isUpToDate: true, asked: daysAgo(10), ...both };
    const id = await arrange(actor, answered);
    await d1.d1.prepare('update season_refreshes set answered_at = null').run();
    const answeredAt = async () => (await actor.ports.seasons.findList(id)).refresh?.answeredAt;
    expect(await answeredAt()).toEqual(daysAgo(10));

    for (const days of [3, 0]) await askWithoutAnswer(actor, id, daysAgo(days));

    expect(await answeredAt()).toEqual(daysAgo(10));
  });
});

// Only a file that was imported can hold seasons without saying where they came from.
describe('seasons of which no answer is on record', () => {
  test('stay missing once the series is asked about and nothing answers', async () => {
    const actor = await inD1();
    const id = await arrange(actor, { name: 'Imported', isUpToDate: true, ...both });
    await d1.d1.prepare('delete from season_refreshes').run();

    await askWithoutAnswer(actor, id, now);

    const list = await actor.ports.seasons.findList(id);
    expect(list).toMatchObject({ seasons: [{ number: 1 }, { number: 2 }], refresh: null });
    const { items } = await actor.ports.library.listStubs({}, { limit: 5 }, '2026-12-28');
    expect(items).toMatchObject([{ isUpToDate: false }]);
  });
});

describe('a change that was recorded without what a rating came after', () => {
  test('can be undone while the column holds a season', async () => {
    const actor = await inD1();
    const id = await arrange(actor, { name: 'Rolled back', isUpToDate: true, ...both });
    const written = await actor.update([{ titleId: id, rating: 7 }], owner);
    await d1.d1.prepare('update stubs set rated_after_season = 3').run();
    await asWrittenBefore();

    const undone = await actor.undoWrite(acceptedIn(written).writeId, owner);

    expect(acceptedIn(undone).stub).toMatchObject({ rating: null });
  });
});

describe('the list of those up to date', () => {
  test('starts from the stubs that are being watched, and keeps the order', async () => {
    await d1.empty();
    const watched = watch(d1.d1);
    const actor = actorOn(createD1Storage(watched.d1));
    const dated = ['2026-01-02', null, '2026-03-04', null, '2026-03-04'];
    for (const [index, watchedOn] of dated.entries()) {
      const added = await actor.add({ kind: 'series', name: `Up ${index}` }, owner);
      const titleId = idIn(added);
      await giveSeasons(actor.ports, titleId, seasonsTo(1));
      const day = watchedOn && { watchedOn, datePrecision: 'day' };
      await actor.log([{ titleId, seasonNumber: 1, ...day }], owner);
    }
    const list = (isUpToDate?: boolean, after?: PageAfter) =>
      actor.ports.library.listStubs(
        isUpToDate === undefined ? {} : { isUpToDate },
        { limit: 2, ...(after && { after }) },
        '2026-12-28',
      );
    const all = async (isUpToDate?: boolean) => {
      let page = await list(isUpToDate);
      const names = page.items.map(({ title }) => title.name);
      while (page.next) {
        page = await list(isUpToDate, page.next);
        names.push(...page.items.map(({ title }) => title.name));
      }
      return names;
    };
    const unfiltered = await all();

    watched.ran.length = 0;
    expect(await all(true)).toEqual(unfiltered);

    for (const { sql, values } of watched.ran) {
      const statement = d1.d1.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...values);
      const plan = await statement.all<{ detail: string }>();
      expect(plan.results[0]?.detail).toContain('stubs USING INDEX stubs_status_updated_at');
    }
  });
});

describe('a series of 100 seasons', () => {
  test('is logged in one write and undone by one undo, within the queries of a request', async () => {
    await d1.empty();
    const watched = watch(d1.d1);
    const actor = actorOn(createD1Storage(watched.d1));
    const added = await actor.add({ kind: 'series', name: 'The Long Run' }, owner);
    const titleId = idIn(added);
    await giveSeasons(actor.ports, titleId, seasonsTo(100));

    watched.ran.length = 0;
    const logged = await actor.every(
      { titleId, rating: 9, reaction: 'é'.repeat(4000) },
      { ...owner, key: 'all' },
    );
    const logging = watched.ran.length;

    const made = acceptedIn(logged);
    expect(made.records).toHaveLength(101);
    const [entry] = await actor.ports.library.findEntries([titleId]);
    expect(entry?.viewings).toHaveLength(100);
    expect(entry?.stub).toMatchObject({ status: 'watching', ratedAfterSeason: 100, version: 1 });
    const writes = await actor.ports.changeLog.findWrite(made.writeId ?? '');
    expect(writes).toHaveLength(101);

    watched.ran.length = 0;
    const undone = await actor.undoWrite(made.writeId, { ...owner, key: 'back' });
    const undoing = watched.ran.length;

    expect(acceptedIn(undone).outcome).toBe('saved');
    const [after] = await actor.ports.library.findEntries([titleId]);
    expect(after).toMatchObject({ viewings: [], stub: null });
    // A request of a free Worker may make 50, and a batch counts as one of them.
    expect({ logging, undoing }).toEqual({ logging: 15, undoing: 15 });
  });
});
