import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { DATABASE_TIME, removeTakenUpTo } from './backup.ts';
import { changeOneRow, openRehearsal, type Rehearsal } from './rehearsal.ts';

// Each backup starts a database of its own, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const names = Array.from({ length: 24 }, (_, index) => `PRODUCTION_${index}`);
let databases: Awaited<ReturnType<typeof openLocalDatabases>>;
let world: Rehearsal;
beforeAll(async () => {
  databases = await openLocalDatabases(names);
});
afterAll(() => databases.close());
beforeEach(async () => {
  const next = databases.databases[names.pop() ?? ''];
  if (!next) throw new Error('There are more tests than databases');
  world = openRehearsal(next);
  await world.start();
  // The library starts with an invented deletion, long ago.
  await world.query('DELETE FROM deletions');
});
afterEach(() => world.close());

const said = () => world.printed.join('\n');
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** A backup of that time, with all the keys that one can have, or only those given. */
function add(
  kind: 'weekly' | 'backup',
  takenAt: number,
  keys = ['part-0001', 'part-0002', 'manifest', 'checked', 'changed'],
): string {
  const name = `${kind}/${new Date(takenAt).toISOString().replaceAll(':', '-')}-abc1234`;
  for (const key of keys) world.kv.set(`${name}/${key}`, '{}');
  return name;
}
const keysOf = (name: string) => [...world.kv.keys()].filter((key) => key.startsWith(`${name}/`));
const isThere = (name: string) => keysOf(name).length > 0;

const deletedAt = (at: unknown, id = String(at)) =>
  world.query('INSERT INTO deletions (id, deleted_at) VALUES (?, ?)', [id, at]);

/** Both kinds, from before and from after `at`, and one that was never finished. */
function around(at: number) {
  return {
    before: [
      add('weekly', at - DAY),
      add('backup', at - DAY),
      add('backup', at - 2 * DAY, ['part-0001']),
      add('weekly', at),
    ],
    after: [add('weekly', at + 1), add('backup', at + HOUR)],
  };
}

test('seven days after a deletion every copy from before it goes, and no newer one', async () => {
  const at = world.now();
  await deletedAt(at);
  const { before, after } = around(at);
  // The run is a minute after what came before it.
  world.pass(7 * DAY - HOUR);

  expect(await world.backUpWeekly()).toEqual({ ok: true });
  expect(before.filter((name) => !isThere(name))).toEqual([]);
  expect(said()).not.toContain('from before everything was deleted');

  world.pass(HOUR);
  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(before.filter(isThere)).toEqual([]);
  expect(after.filter((name) => keysOf(name).length === 5)).toEqual(after);
  expect(said()).toContain('Copies from before everything was deleted were removed.');
  expect(said()).not.toContain('::warning::');
  // Twice does no more.
  const held = [...world.kv.keys()].filter((key) => !key.startsWith('weekly/2027'));
  world.pass(60_000);
  expect(await world.backUpWeekly()).toEqual({ ok: true });
  expect([...world.kv.keys()]).toEqual(expect.arrayContaining(held));
});

test('the time is the database’s, and it is read before the first row', async () => {
  const asked: string[] = [];
  world.faults.duringRead = async (sql) => {
    asked.push(sql);
  };

  await world.backUpWeekly();

  expect(asked.indexOf(DATABASE_TIME)).toBeGreaterThan(-1);
  expect(asked.indexOf(DATABASE_TIME)).toBeLessThan(
    asked.findIndex((sql) => sql.startsWith('SELECT * FROM')),
  );
  // And the database understands it.
  const [row] = await world.query(DATABASE_TIME);
  expect(Number.isInteger(row?.['now'])).toBe(true);
});

test('a copy whose reading began before the deletion goes too', async () => {
  let isDeleted = false;
  world.faults.duringRead = async (sql) => {
    if (isDeleted || !sql.startsWith('SELECT * FROM "titles"')) return;
    isDeleted = true;
    world.pass(1_000);
    await deletedAt(world.now(), 'while-read');
  };
  expect(await world.backUpWeekly()).toEqual({ ok: true });
  const [first = ''] = [...world.kv.keys()].filter((key) => key.endsWith('/manifest'));
  world.pass(7 * DAY);

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(world.kv.has(first)).toBe(false);
  expect([...world.kv.keys()].filter((key) => key.endsWith('/manifest'))).toHaveLength(1);
});

test('a second deletion within the week does not put off the first', async () => {
  const first = world.now();
  const older = add('weekly', first - DAY);
  await deletedAt(first);
  const between = add('backup', first + DAY);
  await deletedAt(first + 3 * DAY);
  world.pass(7 * DAY);

  await world.backUpWeekly();
  expect([isThere(older), isThere(between)]).toEqual([false, true]);

  world.pass(3 * DAY);
  await world.backUpWeekly();
  expect(isThere(between)).toBe(false);
});

test.for([
  [
    'no table',
    async () => {
      await world.query('DROP TABLE deletions');
    },
  ],
  ['no row', async () => {}],
  ['a text for the time', () => deletedAt('long ago')],
  ['a fraction', () => deletedAt(world.now() - 8 * DAY + 0.5)],
  ['a time before 1970', () => deletedAt(-1)],
  ['a time still to come', () => deletedAt(world.now() + 52 * 7 * DAY)],
] as const)('with %s in the record, nothing is removed', async ([, spoil]) => {
  const at = world.now();
  const { before, after } = around(at - 8 * DAY);
  await spoil();

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect([...before, ...after].filter((name) => !isThere(name))).toEqual([]);
  expect(said()).not.toContain('::warning::');
});

test('cut off half-way, what is left never counts as whole, and the next run finishes', async () => {
  const at = world.now();
  await deletedAt(at);
  const old = add('weekly', at - DAY);
  world.pass(7 * DAY);
  // The third removal fails.
  let removals = 0;
  Object.defineProperty(world.faults, 'removals', {
    configurable: true,
    get: () => {
      removals += 1;
      return removals > 2;
    },
  });

  // What is left of it is also an old one that could not be removed.
  expect(await world.backUpWeekly()).toEqual({ ok: true, copiesKept: true, oldKept: true });

  expect(keysOf(old).map((key) => key.slice(old.length + 1))).toEqual([
    'part-0001',
    'part-0002',
    'changed',
  ]);
  expect(said()).toMatch(
    /^::warning::The backup is good, but copies from before everything was deleted could not be removed\. The next weekly backup tries again\. [^\n]+$/m,
  );
  Object.defineProperty(world.faults, 'removals', { configurable: true, value: false });

  expect(await world.backUpWeekly()).toEqual({ ok: true });
  expect(isThere(old)).toBe(false);
});

test('a name that says no time is left, and said so', async () => {
  const at = world.now();
  await deletedAt(at);
  for (const name of ['weekly/by-hand', 'backup/2026-13-45T99-00-00.000Z-abc1234']) {
    world.kv.set(`${name}/manifest`, '{}');
  }
  world.kv.set('backup/loose', '{}');
  world.pass(7 * DAY);

  await world.backUpWeekly();

  expect([...world.kv.keys()].filter((key) => /by-hand|2026-13|loose/.test(key))).toHaveLength(3);
  expect(said()).toContain('::warning::Some stored names say no time, so those were left.');
});

test('a new backup that fails removes nothing', async () => {
  const at = world.now();
  await deletedAt(at);
  const { before } = around(at);
  world.pass(7 * DAY);
  world.faults.changeStored = changeOneRow;

  expect(await world.backUpWeekly()).toEqual({ ok: false });

  expect(before.filter((name) => !isThere(name))).toEqual([]);
});

test('a deployment removes nothing for a deletion', async () => {
  const at = world.now();
  await deletedAt(at);
  const old = add('weekly', at - DAY);
  world.pass(8 * DAY);
  world.commit({ 'migrations/9001_note.sql': 'ALTER TABLE tags ADD note text;' });

  expect(await world.deploy()).toEqual({ ok: true });

  expect(isThere(old)).toBe(true);
});

// The last line of defence: a run that read a wrong time of deletion still keeps its own copy.
test('the backup that the run has just made is never removed, however old it looks', async () => {
  const made = 'weekly/2026-12-01T00-00-00.000Z-abc1234';
  const other = 'weekly/2026-12-02T00-00-00.000Z-abc1234';
  const held = new Set([`${made}/manifest`, `${other}/manifest`]);
  const storage = {
    list: async (prefix: string) => [...held].filter((key) => key.startsWith(prefix)),
    remove: async (key: string) => {
      held.delete(key);
    },
  } as unknown as Parameters<typeof removeTakenUpTo>[0];

  const done = await removeTakenUpTo(storage, new Date('2027-01-01T00:00:00.000Z'), made);

  expect(done).toEqual({ removed: 1, untimed: 0 });
  expect([...held]).toEqual([`${made}/manifest`]);
});
