import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import {
  acceptedIn,
  codesIn,
  createUseCases,
  giveSeasons,
  owner,
  refusedIn,
} from '#application/in-memory/use-cases.ts';
import { listNewSeasons } from '#application/list-new-seasons.ts';
import { readTitle } from '#application/read-title.ts';
import type { Season } from '#domain/season.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { getStubTool } from '#mcp/get-stub.ts';
import { listNewSeasonsTool } from '#mcp/list-new-seasons.ts';
import type { McpPorts } from '#mcp/tool.ts';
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

const app = { clientId: 'example', clientName: 'Example', begunAt: new Date(0) };
const assistant = { actor: 'assistant' as const, ...app };

function actorOn(storage: Storage) {
  let time = new Date('2026-12-28T12:00:00.000Z');
  const ports = {
    ...storage,
    newId: createTestIds(),
    now: () => time,
    hash: sha256,
    configuredTimeZone: 'UTC',
  };
  return {
    ...createUseCases(ports),
    ports,
    at: (moment: string) => {
      time = new Date(moment);
    },
  };
}

type Actor = ReturnType<typeof actorOn>;

const season = (number: number, premieredOn: string | null): Season => ({
  number,
  name: null,
  episodeCount: null,
  premieredOn,
});

/** A series of which season 1 was watched long ago, with season 2 as the catalogue has it. */
async function arrange(actor: Actor, second: string | null = '2026-06-01', third?: string) {
  const { title } = acceptedIn(
    await actor.add({ kind: 'series', name: 'Salt Road', isDifferent: true }, owner),
  );
  if (!title) throw new Error('There is no title');
  const titleId = title.id;
  const seasons = [season(1, '2020-01-01'), season(2, second)];
  if (third) seasons.push(season(3, third));
  await giveSeasons(actor.ports, titleId, seasons);
  await actor.log(
    [{ titleId, seasonNumber: 1, watchedOn: '2020-02-01', datePrecision: 'day' }],
    owner,
  );
  await actor.update([{ titleId, status: 'watching' }], owner);
  return titleId;
}

const setDate = (actor: Actor, titleId: string, date: string | null, number = 2) =>
  actor.update([{ titleId, localSeasonDate: { season: number, date } }], owner);

/** Everything that says when a season is, or goes by it. */
async function saidOf(actor: Actor, titleId: string) {
  const { ports } = actor;
  const read = await readTitle(ports, titleId);
  const listed = await listNewSeasons(ports, { limit: 50 });
  const stubs = await ports.library.listStubs(
    {},
    { limit: 50 },
    ports.now().toISOString().slice(0, 10),
  );
  const second = read?.seasons.find(({ number }) => number === 2);
  return {
    season: second && {
      premieredOn: second.premieredOn,
      localDate: second.localDate,
      isDue: second.isDue,
      isNew: second.isNew,
    },
    listed: listed.items.map(({ season: each, isDue }) => ({
      number: each.number,
      premieredOn: each.premieredOn,
      localDate: each.localDate,
      isDue,
    })),
    nextSeason: read?.nextSeason,
    isUpToDate: [
      read?.isUpToDate,
      stubs.items.find(({ title }) => title.id === titleId)?.isUpToDate,
    ],
  };
}

describe.each([
  ['in memory', async () => actorOn(createInMemoryStorage(createTestIds()))],
  [
    'in D1',
    async () => {
      await d1.empty();
      return actorOn(createD1Storage(d1.d1));
    },
  ],
])('%s', (_name, create) => {
  test('without a date of the owner, the catalogue decides', async () => {
    const actor = await create();
    const titleId = await arrange(actor);

    expect(await saidOf(actor, titleId)).toEqual({
      season: { premieredOn: '2026-06-01', localDate: null, isDue: false, isNew: true },
      listed: [{ number: 2, premieredOn: '2026-06-01', localDate: null, isDue: false }],
      nextSeason: 2,
      isUpToDate: [false, false],
    });
  });

  test('a later local date makes a season still to come, and both dates are kept', async () => {
    const actor = await create();
    const titleId = await arrange(actor);

    await setDate(actor, titleId, '2027-03-01');

    expect(await saidOf(actor, titleId)).toEqual({
      season: { premieredOn: '2026-06-01', localDate: '2027-03-01', isDue: true, isNew: true },
      listed: [{ number: 2, premieredOn: '2026-06-01', localDate: '2027-03-01', isDue: true }],
      nextSeason: null,
      isUpToDate: [true, true],
    });
    const finished = await actor.finish({ titleId, seasonNumber: 2 }, owner);
    expect(refusedIn(finished).code).toBe('not_next_season');
  });

  test('a local date can bring out a season that the catalogue has no date for', async () => {
    const actor = await create();
    const titleId = await arrange(actor, null);

    await setDate(actor, titleId, '2026-12-01');

    expect(await saidOf(actor, titleId)).toMatchObject({
      season: { premieredOn: null, localDate: '2026-12-01', isDue: false, isNew: true },
      nextSeason: 2,
      isUpToDate: [false, false],
    });
  });

  test('a local date from before the season before was watched makes a season not new', async () => {
    const actor = await create();
    const titleId = await arrange(actor);

    await setDate(actor, titleId, '2020-01-15');

    expect(await saidOf(actor, titleId)).toMatchObject({
      season: { isNew: false, isDue: false },
      listed: [],
    });
  });

  test('new seasons are in the order of the dates that decide, page by page', async () => {
    const actor = await create();
    const titleId = await arrange(actor, '2026-06-01', '2026-07-01');

    await setDate(actor, titleId, '2027-03-01');

    const first = await listNewSeasons(actor.ports, { limit: 1 });
    const rest = await listNewSeasons(actor.ports, {
      limit: 1,
      ...(first.next && { after: first.next }),
    });
    expect([...first.items, ...rest.items].map((item) => item.season.number)).toEqual([2, 3]);
  });

  test.for([
    ['UTC', '2027-01-04T23:59:00Z', true],
    ['UTC', '2027-01-05T00:00:00Z', false],
    ['Pacific/Auckland', '2027-01-04T11:00:00Z', false],
    ['America/Los_Angeles', '2027-01-05T07:59:00Z', true],
    ['America/Los_Angeles', '2027-01-05T08:00:00Z', false],
  ] as const)(
    'in %s at %s a local date of 5 January is to come: %s',
    async ([zone, moment, isDue]) => {
      const actor = await create();
      const titleId = await arrange(actor);
      await setDate(actor, titleId, '2027-01-05');
      await actor.ports.preferences.save({ timeZone: zone }, actor.ports.now());

      actor.at(moment);
      const read = await readTitle(actor.ports, titleId);
      const listed = await listNewSeasons(actor.ports, { limit: 50 });

      expect(read).toMatchObject({ nextSeason: isDue ? null : 2 });
      expect(listed.items).toMatchObject([{ isDue }]);
    },
  );

  test('changing and clearing are each undone, and clearing goes back to the catalogue', async () => {
    const actor = await create();
    const titleId = await arrange(actor);
    await setDate(actor, titleId, '2027-03-01');
    const changed = acceptedIn(await setDate(actor, titleId, '2027-04-01'));
    const cleared = acceptedIn(await setDate(actor, titleId, null));
    expect(cleared.stub?.localSeasonDates).toEqual([]);

    await actor.undoWrite(cleared.writeId, owner);
    expect((await saidOf(actor, titleId)).season?.localDate).toBe('2027-04-01');
    await actor.undoWrite(changed.writeId, owner);
    expect((await saidOf(actor, titleId)).season?.localDate).toBe('2027-03-01');
    const [newest] = (await actor.ports.changeLog.listChanges({}, { limit: 1 })).items;
    expect(newest).toMatchObject({ entity: 'stub', operation: 'undo_change' });
  });

  test('dates of several seasons are kept in order', async () => {
    const actor = await create();
    const titleId = await arrange(actor, '2026-06-01', '2026-07-01');

    const said = await actor.update(
      [
        { titleId, localSeasonDate: { season: 3, date: '2027-05-01' } },
        { titleId, localSeasonDate: { season: 2, date: '2027-03-01' } },
      ],
      owner,
    );

    expect(acceptedIn(said).stub?.localSeasonDates).toEqual([
      { season: 2, date: '2027-03-01' },
      { season: 3, date: '2027-05-01' },
    ]);
  });

  test('a film takes no season date', async () => {
    const actor = await create();
    const { title } = acceptedIn(await actor.add({ kind: 'film', name: 'Silt' }, owner));
    const titleId = title?.id ?? '';
    await actor.update([{ titleId, status: 'want' }], owner);

    expect(codesIn(await setDate(actor, titleId, '2027-01-01'))).toEqual(['season_not_allowed']);
  });

  // Only a file that was imported can put one there.
  test('a date that a film came with can be cleared', async () => {
    const actor = await create();
    const added = acceptedIn(await actor.add({ kind: 'film', name: 'Silt' }, owner));
    const titleId = added.title?.id ?? '';
    await actor.update([{ titleId, status: 'want' }], owner);
    const [entry] = await actor.ports.library.findEntries([titleId]);
    if (!entry?.stub) throw new Error('There is no stub');
    const before = entry.stub;
    const after = { ...before, localSeasonDates: [{ season: 2, date: '2027-01-01' }], version: 2 };
    const made = { id: actor.ports.newId(), clientId: null, clientName: null };
    const change = { ...made, actor: 'owner' as const, operation: 'import' };
    await actor.ports.library.save([
      { changes: [{ ...change, createdAt: actor.ports.now(), entity: 'stub', before, after }] },
    ]);

    const cleared = acceptedIn(await setDate(actor, titleId, null));

    expect(cleared.stub?.localSeasonDates).toEqual([]);
  });

  test('a title takes no more dates than it has room for', async () => {
    const actor = await create();
    const titleId = await arrange(actor);
    const items = Array.from({ length: 101 }, (_, index) => ({
      titleId,
      localSeasonDate: { season: index + 1, date: '2027-01-01' },
    }));
    for (let from = 0; from < 100; from += 25) {
      await actor.update(items.slice(from, from + 25), owner);
    }

    expect(codesIn(await actor.update(items.slice(100), owner))).toEqual(['too_many_season_dates']);
  });

  test('an assistant replaces or clears a date only of a stub it has read', async () => {
    const actor = await create();
    const titleId = await arrange(actor);
    const first = await actor.update(
      [{ titleId, localSeasonDate: { season: 2, date: '2027-03-01' } }],
      assistant,
    );
    expect(codesIn(first)).toEqual(['saved']);

    for (const date of ['2027-04-01', null]) {
      const blind = await actor.update(
        [{ titleId, localSeasonDate: { season: 2, date } }],
        assistant,
      );
      expect(codesIn(blind)).toEqual(['conflict']);
    }
  });

  test('the read tools give both dates, each named for what it is', async () => {
    const actor = await create();
    const titleId = await arrange(actor);
    await setDate(actor, titleId, '2027-03-01');
    const who = { clientId: 'app', clientName: 'App', begunAt: new Date(0) };
    const context = { app: { ...who, scopes: ['library:read' as const] }, note: () => {} };
    const call = async (tool: typeof getStubTool | typeof listNewSeasonsTool, sent: object) => {
      const ports = actor.ports as unknown as McpPorts;
      return tool.call(ports, context, sent, new AbortController().signal);
    };

    const stub = await call(getStubTool, { titleId });
    const listed = await call(listNewSeasonsTool, {});

    expect(stub.structuredContent).toMatchObject({
      stub: {
        localSeasonDates: [{ seasonNumber: 2, localDate: '2027-03-01', premieredOn: '2026-06-01' }],
      },
    });
    expect(listed.structuredContent).toMatchObject({
      items: [{ premieredOn: '2026-06-01', localDate: '2027-03-01', isDue: true }],
    });
    for (const answer of [stub, listed]) {
      expect(JSON.stringify(answer.content)).toContain('firstAiredAnywhere');
    }
  });

  test('neither a refresh nor a link to another record changes a local date', async () => {
    const actor = await create();
    const titleId = await arrange(actor);
    await setDate(actor, titleId, '2027-03-01');

    await giveSeasons(actor.ports, titleId, [season(1, '2020-01-01'), season(2, '2026-09-01')]);
    expect((await saidOf(actor, titleId)).season).toMatchObject({
      premieredOn: '2026-09-01',
      localDate: '2027-03-01',
    });

    const [entry] = await actor.ports.library.findEntries([titleId]);
    if (!entry) throw new Error('There is no title');
    const before = entry.title;
    const externalIds = [{ provider: 'tvmaze', externalId: 'another' }];
    const made = { id: actor.ports.newId(), actor: 'owner', clientId: null, clientName: null };
    await actor.ports.library.save([
      {
        changes: [
          {
            ...made,
            actor: 'owner',
            operation: 'link_title',
            createdAt: actor.ports.now(),
            entity: 'title',
            before,
            after: { ...before, externalIds },
          },
        ],
      },
    ]);
    await giveSeasons(actor.ports, titleId, [season(1, '2020-01-01'), season(2, null)]);

    expect((await saidOf(actor, titleId)).season).toMatchObject({
      premieredOn: null,
      localDate: '2027-03-01',
      isDue: true,
    });
  });
});
