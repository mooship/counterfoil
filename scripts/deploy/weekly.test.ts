import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { backedUp, leftOut, readBackup, readLibraryRows } from './backup.ts';
import { createCloudflare } from './cloudflare.ts';
import { changeOneRow, openRehearsal, type Rehearsal, secrets } from './rehearsal.ts';
import { restore } from './restore.ts';
import { Refusal } from './stand-in.ts';
import { weeklyOutputs } from './weekly.ts';

// Each backup starts a database of its own, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const names = Array.from({ length: 32 }, (_, index) => `PRODUCTION_${index}`);
let databases: Awaited<ReturnType<typeof openLocalDatabases>>;
const open = () => {
  const next = databases.databases[names.pop() ?? ''];
  if (!next) throw new Error('There are more tests than databases');
  return openRehearsal(next);
};
let world: Rehearsal;
beforeAll(async () => {
  databases = await openLocalDatabases(names);
});
afterAll(() => databases.close());
beforeEach(async () => {
  world = open();
  await world.start();
});
afterEach(() => world.close());

const said = () => world.printed.join('\n');
const whole = (kind: string) =>
  [...world.kv.keys()].filter((key) => key.startsWith(`${kind}/`) && key.endsWith('/manifest'));
const account = {
  accountId: secrets.CLOUDFLARE_ACCOUNT_ID,
  token: secrets.CLOUDFLARE_API_TOKEN,
};
const week = 7 * 24 * 60 * 60_000;

/** As earlier weeks left them, the oldest first. */
function addEarlier(count: number, marks = ['checked']): string[] {
  return Array.from({ length: count }, (_, index) => {
    const day = String(index + 1).padStart(2, '0');
    const name = `weekly/2026-01-${day}T02-37-00.000Z-abc1234`;
    for (const part of ['part-0001', 'manifest', ...marks]) world.kv.set(`${name}/${part}`, '{}');
    return name;
  });
}
const left = (earlier: string[]) => earlier.filter((name) => world.kv.has(`${name}/manifest`));

test('it writes only the time of the backup, and asks for nothing but that and the storage', async () => {
  const asked: string[] = [];
  world.faults.duringRead = async (sql) => {
    asked.push(sql);
  };

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(whole('weekly')).toHaveLength(1);
  expect(whole('backup')).toEqual([]);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((sql) => !/^(SELECT|PRAGMA table_(list|info))\b/.test(sql))).toEqual([
    expect.stringMatching(/^INSERT INTO backup_records .+ ON CONFLICT/s),
  ]);
  const paths = [
    `POST /d1/database/${secrets.D1_DATABASE_ID}/query`,
    `GET /d1/database/${secrets.D1_DATABASE_ID}/time_travel/bookmark`,
    'GET /workers/scripts/counterfoil/deployments?per_page=20',
    'GET /workers/scripts/counterfoil/versions/00000000-0000-4000-8000-000000000001',
  ];
  const storage = `/storage/kv/namespaces/${secrets.BACKUPS_KV_ID}/`;
  expect(
    world.requests.filter(
      (one) => !(paths.includes(one) || one.split(' ')[1]?.startsWith(storage)),
    ),
  ).toEqual([]);
  expect(world.environmentsSeen).toEqual([]);
});

const recorded = async () =>
  (await world.query('SELECT id, taken_at FROM backup_records')).map((row) => ({ ...row }));
/** The library starts with an invented time on record, long ago. */
const seeded = [{ id: 'weekly', taken_at: 1 }];

/** When the only backup says that it was taken. */
function takenAt(): number {
  const [key = ''] = whole('weekly');
  return Date.parse(JSON.parse(world.kv.get(key) ?? '{}').takenAt);
}

test('a backup that passed records when it was taken, and not when that was written down', async () => {
  world.faults.changeStored = (key, value) => {
    if (key.endsWith('/manifest')) world.pass(3_600_000);
    return value;
  };

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(takenAt()).toBeLessThanOrEqual(world.now() - 3_600_000);
  expect(await recorded()).toEqual([{ id: 'weekly', taken_at: takenAt() }]);
  expect(said()).not.toContain('::warning::');
});

test('a later backup replaces the time, and the time never goes back', async () => {
  await world.backUpWeekly();
  const first = takenAt();
  world.pass(week);
  await world.backUpWeekly();
  const [{ taken_at: second } = {}] = await recorded();
  expect(Number(second)).toBeGreaterThan(first);

  // Later than the next copy is taken, but not later than when that is written down.
  world.faults.changeStored = (key, value) => {
    if (key.endsWith('/manifest')) world.pass(3_600_000);
    return value;
  };
  const later = world.now() + 1_800_000;
  await world.query('UPDATE backup_records SET taken_at = ?', [later]);
  expect(await world.backUpWeekly()).toEqual({ ok: true });
  expect(await recorded()).toEqual([{ id: 'weekly', taken_at: later }]);
});

test('a time on record that is still to come does not block the next one', async () => {
  await world.query('UPDATE backup_records SET taken_at = ?', [world.now() + 52 * week]);

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(await recorded()).toEqual([{ id: 'weekly', taken_at: takenAt() }]);
});

test.for([
  [
    'has no table for it',
    /./,
    async () => {
      await world.query('DROP TABLE backup_records');
    },
  ],
  [
    'refuses it',
    /\(400\)\. Not possible for \[private\] today \[7500\]$/,
    async () => {
      world.faults.duringRead = async (sql) => {
        const id = secrets.D1_DATABASE_ID;
        // Broken in the middle of a private value, which must be hidden all the same.
        const broken = `${id.slice(0, 10)}\n${id.slice(10)}`;
        if (sql.startsWith('INSERT'))
          throw new Refusal(400, 7500, `Not possible for ${broken}\ntoday`);
      };
    },
  ],
  [
    'cannot be reached',
    /reach/i,
    async () => {
      world.faults.duringRead = async (sql) => {
        if (sql.startsWith('INSERT')) throw new TypeError('fetch failed');
      };
    },
  ],
] as const)('a good backup stays good if the database %s', async ([, cause, spoil]) => {
  const earlier = addEarlier(14);
  await spoil();

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  const warnings = world.printed.filter((line) => line.startsWith('::warning::'));
  expect(warnings).toEqual([
    expect.stringMatching(
      /^::warning::The backup is good, but its time could not be recorded, so Settings will not show it\. [^\r\n]+$/,
    ),
  ]);
  expect(warnings[0]).toMatch(cause);
  for (const value of Object.values(secrets)) expect(said()).not.toContain(value);
  expect(whole('weekly')).toHaveLength(12);
  expect(left(earlier)).toEqual(earlier.slice(3));
  const added = [...world.kv.keys()].filter((key) => key.startsWith('weekly/2026-12-'));
  expect(added).toContainEqual(expect.stringMatching(/\/checked$/));
});

test('a backup that fails a check records nothing', async () => {
  world.faults.changeStored = changeOneRow;
  expect(await world.backUpWeekly()).toEqual({ ok: false });

  world.faults.changeStored = (_, value) => value;
  world.faults.storePart = (key) => key.endsWith('/checked');
  expect(await world.backUpWeekly()).toEqual({ ok: false });

  expect(await recorded()).toEqual(seeded);
});

test('the owner restores a weekly backup into an empty database, and it is the same library', async () => {
  expect(await world.backUpWeekly()).toEqual({ ok: true });
  const target = open();
  for (const [key, value] of world.kv) target.kv.set(key, value);
  const printed: string[] = [];
  const restoreNamed = (name?: string) =>
    restore({
      environment: { ...secrets, NEW_DATABASE_ID: secrets.D1_DATABASE_ID },
      plainEnvironment: {},
      name,
      repository: world.folder,
      fetch: target.fetch,
      run: target.run,
      wait: async () => {},
      ask: async () => 'counterfoil-practice',
      print: (line) => printed.push(line),
    });

  // One that did not pass is not offered.
  target.kv.set('weekly/2026-12-25T02-37-00.000Z-abc1234/manifest', '{}');
  await restoreNamed();
  expect(printed).toEqual([expect.stringMatching(/^weekly\/2026-12-24T/)]);
  await restoreNamed(printed[0]);

  const original = await readLibraryRows(world.query);
  expect(original.length).toBeGreaterThan(backedUp.length);
  expect(await readLibraryRows(target.query)).toEqual(original);
  target.close();
});

test('nothing that lets anybody in is in it', async () => {
  // Found by what their columns are called, so that a new one cannot be forgotten.
  const tables = await world.query("SELECT name, sql FROM sqlite_master WHERE type = 'table'");
  const secretive = tables
    .filter(({ sql }) => /passkey|token|credential|challenge|public_key/i.test(String(sql)))
    .map(({ name }) => String(name));
  expect(secretive).toEqual(expect.arrayContaining(['passkeys', 'sessions', 'connected_apps']));

  await world.backUpWeekly();

  const [key = ''] = whole('weekly');
  const { lines } = await readBackup(
    createCloudflare(account, { fetch: world.fetch, wait: async () => {} }).storage(
      secrets.BACKUPS_KV_ID,
    ),
    key.slice(0, -'/manifest'.length),
    async () => {},
  );
  const held = new Set(lines.map((line) => JSON.parse(line)[0]));
  expect(held.size).toBe(backedUp.length);
  expect([...secretive, ...leftOut].filter((table) => held.has(table))).toEqual([]);
  const everything = [world.kv.get(key), ...lines].join();
  for (const table of secretive) {
    const [row = {}] = await world.query(`SELECT * FROM "${table}"`);
    const values = Object.entries(row).filter(([name]) => /hash|_key|credential/.test(name));
    for (const [, value] of values) if (value) expect(everything).not.toContain(String(value));
  }
});

test('the last 12 are kept, and those of deployments are left alone', async () => {
  const earlier = addEarlier(14);
  world.kv.set('backup/2020-01-01T00-00-00Z-abc1234/manifest', '{}');

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(left(earlier)).toEqual(earlier.slice(3));
  expect(whole('weekly')).toHaveLength(12);
  expect(whole('backup')).toHaveLength(1);
  // Nothing is left over of those that went.
  expect([...world.kv.keys()].filter((key) => key.startsWith(earlier[0] ?? ''))).toEqual([]);
});

test('a deployment removes no weekly backup', async () => {
  const earlier = addEarlier(14);
  world.commit({ 'migrations/9001_note.sql': 'ALTER TABLE tags ADD note text;' });

  expect(await world.deploy()).toEqual({ ok: true });

  expect(whole('backup')).toHaveLength(1);
  expect(left(earlier)).toEqual(earlier);
});

test('nothing old is removed until the new one was read back and is right', async () => {
  const earlier = addEarlier(14);
  world.faults.changeStored = changeOneRow;

  expect(await world.backUpWeekly()).toEqual({ ok: false });
  expect(said()).toContain('A part of the backup has changed');
  expect(left(earlier)).toEqual(earlier);
  // Whole, but never said to be right.
  const added = [...world.kv.keys()].filter((key) => key.startsWith('weekly/2026-12-'));
  expect(added).toContainEqual(expect.stringMatching(/\/manifest$/));
  expect(added).not.toContainEqual(expect.stringMatching(/\/checked$/));

  world.faults.changeStored = (_, value) => value;
  world.faults.storePart = (key) => key.endsWith('/manifest');
  expect(await world.backUpWeekly()).toEqual({ ok: false });
  expect(left(earlier)).toEqual(earlier);
});

test('a table that cannot be read does not pass for an empty one', async () => {
  world.faults.duringRead = async (sql) => {
    if (sql.includes('FROM "viewings"')) throw new Refusal(400, 7500, 'Not possible');
  };

  expect(await world.backUpWeekly()).toEqual({ ok: false });
  expect(said()).toContain('Cloudflare refused to read the database (400). Not possible [7500]');
  expect(whole('weekly')).toEqual([]);
});

test('a database that the live version does not use is not copied', async () => {
  const another = '99999999-4b5a-4978-8695-a4b3c2d1e0f9';
  world.addDatabase(another);

  expect(await world.backUpWeekly({ D1_DATABASE_ID: another })).toEqual({ ok: false });
  expect(said()).toContain('D1_DATABASE_ID is not the database that the live version uses');
  expect(whole('weekly')).toEqual([]);
});

test('those that were never found to be right cannot push out one that was', async () => {
  const wrong = addEarlier(20, []);
  const good = 'weekly/2025-12-28T02-37-00.000Z-abc1234';
  world.kv.set(`${good}/manifest`, '{}');
  world.kv.set(`${good}/checked`, 'yes');

  expect(await world.backUpWeekly()).toEqual({ ok: true });

  expect(left([good])).toEqual([good]);
  expect(left(wrong)).toEqual([]);
});

test('a backup counts even if an old one could not be removed', async () => {
  addEarlier(14);
  world.faults.removals = true;

  const outcome = await world.backUpWeekly();
  expect(outcome).toEqual({ ok: true, oldKept: true });
  expect(weeklyOutputs(outcome)).toBe('old=kept\n');
  expect(said()).toContain('::warning::Old backups could not be removed');
});

test('copies that are due and could not be removed are reported, and the backup counts', async () => {
  addEarlier(2);
  await world.query("INSERT INTO deletions (id, deleted_at) VALUES ('invented', ?)", [
    world.now() - week,
  ]);
  world.faults.removals = true;

  const failed = await world.backUpWeekly();
  expect(failed).toEqual({ ok: true, copiesKept: true });
  expect(weeklyOutputs(failed)).toBe('copies=kept\n');
  expect(whole('weekly')).toHaveLength(3);

  world.faults.removals = false;
  const worked = await world.backUpWeekly();
  expect(worked).toEqual({ ok: true });
  expect(weeklyOutputs(worked)).toBe('');
});

test('copies whose names say no time were left, so copies count as kept', async () => {
  world.kv.set('weekly/invented/manifest', '{}');
  world.kv.set('weekly/invented/checked', 'yes');
  await world.query("INSERT INTO deletions (id, deleted_at) VALUES ('invented', ?)", [
    world.now() - week,
  ]);

  const outcome = await world.backUpWeekly();

  expect(outcome).toEqual({ ok: true, copiesKept: true });
  expect(said()).toContain('::warning::Some stored names say no time');
});

test('old backups beyond those that are kept are not reported as copies that were due', async () => {
  addEarlier(14);
  world.faults.removals = true;

  expect(await world.backUpWeekly()).toEqual({ ok: true, oldKept: true });
});

test.for([
  ['paused', { AGENT_PAUSED: 'true' }, 'AGENT_PAUSED is set'],
  ['half filled in', { BACKUPS_KV_ID: '' }, 'incomplete. Look at: BACKUPS_KV_ID'],
  ['given a wrong value', { D1_DATABASE_ID: 'counterfoil' }, 'invalid. Look at: D1_DATABASE_ID'],
  // A green run would say that there is a backup.
  [
    'not filled in',
    Object.fromEntries(Object.keys(secrets).map((name) => [name, ''])),
    'not filled in yet',
  ],
] as const)('an environment that is %s fails, and says so', async ([, changes, message]) => {
  expect(await world.backUpWeekly(changes)).toEqual({ ok: false });
  expect(said()).toContain(message);
  expect(world.requests).toEqual([]);
});

test('an empty database is a failure, because it must be the wrong one', async () => {
  const empty = open();
  expect(await empty.backUpWeekly()).toEqual({ ok: false });
  expect(empty.printed.join('\n')).toContain('No migration was ever applied to this database');
  expect(whole('weekly')).toEqual([]);
  empty.close();
});

test('a database that is ahead of this commit is not copied', async () => {
  await world.query("INSERT INTO d1_migrations (name) VALUES ('9000_other.sql')");
  expect(await world.backUpWeekly()).toEqual({ ok: false });
  expect(said()).toContain('has migrations that this commit lacks: 9000_other.sql');
  expect(whole('weekly')).toEqual([]);
});

test('a migration that is merged but not live yet does not matter', async () => {
  world.commit({ 'migrations/9001_note.sql': 'ALTER TABLE tags ADD note text;' });
  expect(await world.backUpWeekly()).toEqual({ ok: true });
});

test('what it prints holds no value of the environment and nothing of the library', async () => {
  world.faults.missingResources.add(secrets.D1_DATABASE_ID);
  await world.backUpWeekly();
  world.faults.missingResources.clear();
  await world.backUpWeekly();

  expect(world.printed.length).toBeGreaterThan(1);
  for (const value of Object.values(secrets)) expect(said()).not.toContain(value);
  // Neither the titles, nor how many there are.
  expect(said()).not.toMatch(/Paper Lighthouse|Orchard|\b\d+ (rows|titles)/);
});

test('each deployment says how old the newest weekly backup is, and warns if that is too old', async () => {
  const deploy = async () => {
    world.printed.length = 0;
    expect(await world.deploy()).toEqual({ ok: true });
    return said();
  };
  expect(await deploy()).toContain('::warning::There is no weekly backup yet.');

  await world.backUpWeekly();
  world.pass(week);
  expect(await deploy()).toMatch(/^Days since the newest weekly backup: 7\.$/m);
  expect(said()).not.toContain('::warning::');

  world.pass(week / 7);
  expect(await deploy()).toContain('::warning::Days since the newest weekly backup: 8.');

  world.pass((13 * week) / 7);
  expect(await deploy()).toContain('::warning::Days since the newest weekly backup: 21.');

  // One that was never found to be right does not count.
  world.kv.set(`weekly/${new Date(world.now()).toISOString().replaceAll(':', '-')}/manifest`, '{}');
  expect(await deploy()).toContain('::warning::Days since the newest weekly backup: 21.');
});

test('a deployment goes on if nobody can say how old the backup is', async () => {
  world.faults.busy = (path) => path.endsWith('/keys');
  world.commit({ 'src/worker.ts': 'export default { next: 1 };' });

  expect(await world.deploy()).toEqual({ ok: true });
  expect(said()).toContain('How old the newest weekly backup is could not be found out.');
  expect(world.events).toEqual(['go live']);
});
