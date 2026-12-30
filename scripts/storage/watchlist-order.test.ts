import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import {
  acceptedIn,
  codesIn,
  createUseCases,
  owner,
  refusedIn,
} from '#application/in-memory/use-cases.ts';
import type { Cursor } from '#domain/page.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';
import { createExamples, saveAll } from './examples.ts';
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

function actorOn(storage: Storage) {
  let time = Date.UTC(2026, 11, 28, 12);
  const ports = {
    ...storage,
    newId: createTestIds(),
    now: () => new Date(time),
    hash: sha256,
    configuredTimeZone: 'UTC',
  };
  const useCases = createUseCases(ports);
  const listed = async () => {
    const { library } = storage;
    let after: Cursor | undefined;
    const items = [];
    do {
      const page = await library.listStubs(
        { statuses: ['want'] },
        { limit: 50, after },
        '2026-12-28',
      );
      items.push(...page.items);
      after = page.next ?? undefined;
    } while (after);
    return items;
  };
  const wait = () => {
    time += 60_000;
  };
  return {
    ...useCases,
    ports,
    wait,
    listed,
    names: async () => (await listed()).map(({ title }) => title.name),
    /** A title of this name, not yet on any list. */
    async title(name: string) {
      const added = await useCases.add({ kind: 'film', name, isDifferent: true }, owner);
      return acceptedIn(added).title?.id ?? '';
    },
    async wanted(...names: string[]) {
      const ids = [];
      for (const name of names) {
        const id = await this.title(name);
        wait();
        await useCases.update([{ titleId: id, status: 'want' }], owner);
        ids.push(id);
      }
      return ids;
    },
    newest: async () => (await storage.changeLog.listChanges({}, { limit: 100 })).items[0],
  };
}

describe.each(implementations)('%s', (_name, create) => {
  let actor: ReturnType<typeof actorOn>;
  let storage: Storage;

  beforeEach(async () => {
    storage = await create();
    actor = actorOn(storage);
  });

  test('a title that joins goes last, and those of one request in the order sent', async () => {
    await actor.wanted('Aa', 'Bb');
    const [cc, dd] = [await actor.title('Cc'), await actor.title('Dd')];
    actor.wait();

    await actor.update([
      { titleId: dd, status: 'want' },
      { titleId: cc, status: 'want' },
    ]);

    expect(await actor.names()).toEqual(['Aa', 'Bb', 'Dd', 'Cc']);
  });

  test('puts titles after another, or at the top, as one change that can be undone', async () => {
    const [aa, , cc, dd] = await actor.wanted('Aa', 'Bb', 'Cc', 'Dd');

    const result = await actor.order({ titleIds: [dd, cc], after: aa });

    expect(codesIn(result)).toEqual(['saved', 'saved']);
    expect(await actor.names()).toEqual(['Aa', 'Dd', 'Cc', 'Bb']);
    await actor.order({ titleIds: [dd] });
    expect(await actor.names()).toEqual(['Dd', 'Aa', 'Cc', 'Bb']);
    expect(codesIn(await actor.order({ titleIds: [dd] }))).toEqual(['unchanged']);

    const first = acceptedIn(result).writeId;
    const refused = refusedIn(await actor.undoWrite(acceptedIn(result).writeId));
    expect(refused.code).toBe('newer_change');
    const newest = await actor.newest();
    expect(refused.blockedBy).toMatchObject({ operation: 'order_watchlist' });
    expect(codesIn(await actor.undo(refused.blockedBy?.changeId ?? ''))).toEqual(['saved']);
    expect(await actor.names()).toEqual(['Aa', 'Dd', 'Cc', 'Bb']);
    expect(codesIn(await actor.undoWrite(first))).toEqual(['saved']);
    expect(await actor.names()).toEqual(['Aa', 'Bb', 'Cc', 'Dd']);
    expect(newest?.operation).toBe('order_watchlist');
  });

  test('keeps the order however often titles are put in the same place', async () => {
    const [aa, bb, cc] = await actor.wanted('Aa', 'Bb', 'Cc');

    for (let turn = 0; turn < 30; turn += 1) {
      actor.wait();
      const moved = turn % 2 === 0 ? cc : bb;
      expect(codesIn(await actor.order({ titleIds: [moved], after: aa }))).toEqual(['saved']);
    }

    expect(await actor.names()).toEqual(['Aa', 'Bb', 'Cc']);
  });

  test('refuses all of a request that names what is not on the list', async () => {
    const [aa, bb] = await actor.wanted('Aa', 'Bb');
    const seen = await actor.title('Seen');
    await actor.log([{ titleId: seen }]);
    const before = (await storage.changeLog.listChanges({}, { limit: 100 })).items.length;

    for (const input of [{ titleIds: [bb, seen] }, { titleIds: [bb], after: seen }]) {
      const result = await actor.order(input);
      expect(codesIn(result)).toEqual(input.titleIds.map(() => 'not_on_watchlist'));
    }

    expect(await actor.names()).toEqual(['Aa', 'Bb']);
    expect(aa).toBeDefined();
    expect((await storage.changeLog.listChanges({}, { limit: 100 })).items).toHaveLength(before);
  });

  test('a title that leaves keeps the order of the others, and comes back last', async () => {
    const [aa] = await actor.wanted('Aa', 'Bb', 'Cc');
    actor.wait();

    const left = await actor.update([{ titleId: aa, status: 'watching' }]);
    expect(await actor.names()).toEqual(['Bb', 'Cc']);
    expect(acceptedIn(left).stub?.watchlistPosition).toBeNull();
    actor.wait();
    const back = await actor.update([{ titleId: aa, status: 'want' }]);
    expect(await actor.names()).toEqual(['Bb', 'Cc', 'Aa']);

    await actor.undoWrite(acceptedIn(back).writeId);
    await actor.undoWrite(acceptedIn(left).writeId);
    expect(await actor.names()).toEqual(['Aa', 'Bb', 'Cc']);
  });

  test('a suggestion that is accepted goes last', async () => {
    await actor.wanted('Aa', 'Bb');
    const suggested = await actor.title('Cc');
    const made = await actor.suggest([{ titleId: suggested, reason: 'Slow films' }]);
    actor.wait();

    await actor.resolve([{ suggestionId: acceptedIn(made).suggestion?.id, outcome: 'accepted' }]);

    expect(await actor.names()).toEqual(['Aa', 'Bb', 'Cc']);
  });

  test('a rating from before a move can still be undone, and the place stays', async () => {
    const [aa, , cc] = await actor.wanted('Aa', 'Bb', 'Cc');
    const rated = await actor.update([{ titleId: cc, rating: 7 }], owner);
    await actor.order({ titleIds: [cc] });

    expect(codesIn(await actor.undoWrite(acceptedIn(rated).writeId))).toEqual(['saved']);

    expect(await actor.names()).toEqual(['Cc', 'Aa', 'Bb']);
    expect((await actor.listed())[0]?.stub.rating).toBeNull();
    expect(aa).toBeDefined();
  });

  test('a change recorded with no place, as before this was kept, can still be undone', async () => {
    const make = createExamples();
    const title = make.title({ name: 'Old' });
    const stub = make.stub(title, { status: 'want' });
    const rated = make.edit(stub, { rating: 7 });
    await saveAll(storage.library, [make.creation({ title, stub })]);
    await saveAll(storage.library, [{ changes: [rated.change] }]);
    // As the migration does, which records nothing that stands in the way of an undo.
    const { version } = rated.after;
    const numbered = { ...rated.after, watchlistPosition: 1_000_000, version: version + 1 };
    await saveAll(storage.library, [{ changes: [make.change('stub', rated.after, numbered)] }]);

    expect(codesIn(await actor.undo(rated.change.id))).toEqual(['saved']);

    const [listed] = await actor.listed();
    expect(listed?.stub).toMatchObject({ rating: null, watchlistPosition: 1_000_000 });
  });

  test('a title that was added and then moved can still be taken away again', async () => {
    await actor.wanted('Aa');
    const added = await actor.title('Bb');
    const wanted = await actor.update([{ titleId: added, status: 'want' }]);
    await actor.order({ titleIds: [added] });

    expect(codesIn(await actor.undoWrite(acceptedIn(wanted).writeId))).toEqual(['saved']);

    expect(await actor.names()).toEqual(['Aa']);
  });

  test('those without a place are last, in the order they were made, on every page', async () => {
    const make = createExamples();
    const many = Array.from({ length: 60 }, (_, place) => {
      const title = make.title({ name: `Film ${place}` });
      const isPlaced = place >= 55;
      const position = isPlaced ? { watchlistPosition: 100 - place } : {};
      return { title, stub: make.stub(title, { status: 'want', ...position }) };
    });
    await saveAll(
      storage.library,
      many.map((each) => make.creation(each)),
    );

    const names = await actor.names();

    expect(names.slice(0, 5)).toEqual([59, 58, 57, 56, 55].map((place) => `Film ${place}`));
    expect(names.slice(5)).toEqual(Array.from({ length: 55 }, (_, place) => `Film ${place}`));
    // A cursor from before the order was by place holds a day, and means the first page.
    const old = await storage.library.listStubs(
      { statuses: ['want'] },
      { limit: 5, after: { sortedBy: '2026-01-01', id: many[0]?.stub.id ?? '' } },
      '2026-12-28',
    );
    expect(old.items.map(({ title }) => title.name)).toEqual(names.slice(0, 5));
  });

  test('one made far ahead sorts as one at the furthest place, and can be moved past', async () => {
    const make = createExamples();
    const far = make.title({ name: 'Far' });
    const near = make.title({ name: 'Near' });
    await saveAll(storage.library, [
      make.creation({
        title: far,
        stub: make.stub(far, { status: 'want', createdAt: new Date('2300-01-01T00:00:00Z') }),
      }),
      make.creation({ title: near, stub: make.stub(near, { status: 'want' }) }),
    ]);

    expect(await actor.names()).toEqual(['Near', 'Far']);
    const listed = await storage.library.listWatchlist();
    expect(listed.every(({ position }) => Number.isSafeInteger(position))).toBe(true);
    await actor.order({ titleIds: [near.id], after: far.id });
    expect(await actor.names()).toEqual(['Far', 'Near']);
  });
});

describe('in D1, when requests meet', () => {
  let watched: ReturnType<typeof watch>;
  let storage: Storage;

  beforeEach(async () => {
    await d1.empty();
    watched = watch(d1.d1);
    storage = createD1Storage(watched.d1);
  });

  test('of two moves of one title at once, the second is refused', async () => {
    const actor = actorOn(storage);
    const [aa, , cc] = await actor.wanted('Aa', 'Bb', 'Cc');
    const other = actorOn(createD1Storage(d1.d1));
    // The first batch reads the titles, and the second saves.
    watched.interruptNextBatch(async () => {
      watched.interruptNextBatch(async () => {
        expect(codesIn(await other.order({ titleIds: [cc] }))).toEqual(['saved']);
      });
    });

    const result = await actor.order({ titleIds: [cc], after: aa });

    expect(codesIn(result)).toEqual(['conflict']);
    expect(await actor.names()).toEqual(['Cc', 'Aa', 'Bb']);
  });

  test('a repeated key moves nothing again, and 25 titles cost few queries', async () => {
    const actor = actorOn(storage);
    const ids = await actor.wanted(...Array.from({ length: 27 }, (_, place) => `Film ${place}`));
    const sender = { ...owner, key: 'once' };
    const input = { titleIds: ids.slice(2), after: ids[0] };
    watched.ran.length = 0;

    const first = await actor.order(input, sender);

    expect(codesIn(first)).toEqual(ids.slice(2).map(() => 'saved'));
    expect(watched.ran.length).toBeLessThan(30);
    await actor.order({ titleIds: [ids[1]] });
    const again = await actor.order(input, sender);
    expect(again).toMatchObject({ ok: true, isRepeat: true });
    expect((await actor.names())[0]).toBe('Film 1');
  });
});

test('the migration numbers what is waiting in the order it was in', async () => {
  const { databases, close } = await openLocalDatabases(['LIBRARY']);
  const { d1: database, migrate } = databases.LIBRARY;
  const all = readMigrations('migrations');
  const added = '0014_watchlist_order.sql';
  expect([...all.keys()]).toContain(added);
  await migrate(new Map([...all].filter(([name]) => name < added)));
  const title = (id: string) =>
    database.prepare(
      `INSERT INTO titles (id, kind, name, source, created_at, updated_at)
      VALUES ('t-${id}', 'film', '${id}', 'manual', 1, 1)`,
    );
  const stub = (id: string, status: string) =>
    database.prepare(
      `INSERT INTO stubs (id, title_id, status, created_at, updated_at)
      VALUES ('${id}', 't-${id}', '${status}', 1, 1)`,
    );
  const viewing = (id: string, of: string, day: string) =>
    database.prepare(
      `INSERT INTO viewings (id, stub_id, watched_on, date_precision, completed, created_at, updated_at)
      VALUES ('${id}', '${of}', '${day}', 'day', 1, 1, 1)`,
    );
  // By newest dated viewing, then those with none, the newest stub first.
  await database.batch([
    ...['a', 'b', 'c', 'd', 'e'].map(title),
    ...['a', 'b', 'c', 'd'].map((id) => stub(id, 'want')),
    stub('e', 'watched'),
    viewing('v1', 'a', '2020-01-01'),
    viewing('v2', 'a', '2025-01-01'),
    viewing('v3', 'b', '2024-01-01'),
    viewing('v4', 'e', '2026-01-01'),
  ]);

  await migrate(all);

  const { results } = await database
    .prepare('SELECT id, watchlist_position AS place FROM stubs ORDER BY place, id')
    .all<{ id: string; place: number | null }>();
  await close();
  expect(results).toEqual([
    { id: 'e', place: null },
    { id: 'a', place: 1_000_000 },
    { id: 'b', place: 2_000_000 },
    { id: 'd', place: 3_000_000 },
    { id: 'c', place: 4_000_000 },
  ]);
}, 30_000);
