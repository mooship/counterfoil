import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';
import { applySql, searchProblems } from '../migrations/library.ts';
import {
  backedUp,
  leftOut,
  listBackups,
  loadRows,
  markChanged,
  queryLocally,
  readBackup,
  readLibraryRows,
  removeOldBackups,
  tablesPresent,
  writeBackup,
} from './backup.ts';
import { createCloudflare, type Query, type Storage } from './cloudflare.ts';
import { openRehearsal, secrets } from './rehearsal.ts';
import { restore } from './restore.ts';

vi.setConfig({ testTimeout: 30_000 });

const migrations = readMigrations('migrations');
const names = ['LIBRARY', 'EMPTY', 'STEPS', 'RESTORED', 'IN_USE', 'ASKED'] as const;
let opened: Awaited<ReturnType<typeof openLocalDatabases<(typeof names)[number]>>>;
const databases = () => opened.databases;
const waits: number[] = [];
const wait = async (milliseconds: number) => {
  waits.push(milliseconds);
};

beforeAll(async () => {
  opened = await openLocalDatabases(names);
  const { d1, migrate } = databases().LIBRARY;
  await migrate(migrations);
  await applySql(d1, readFileSync('scripts/migrations/seed.sql', 'utf8'));
  // More than two pages, one of them of a table whose key has two columns.
  await d1.batch([
    d1.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1100)
       INSERT INTO tags (id, name, created_at, updated_at)
       SELECT printf('more-%04d', i), 'tag ''"' || char(10) || ' ありがとう ' || i, 1, 1 FROM n`,
    ),
    d1.prepare(
      "INSERT INTO stub_tags (stub_id, tag_id, created_at) SELECT stubs.id, tags.id, 1 FROM stubs, tags WHERE tags.id LIKE 'more-%'",
    ),
  ]);
});
afterAll(() => opened.close());
beforeEach(() => {
  waits.length = 0;
});

function createStorage() {
  const values = new Map<string, string>();
  const storage: Storage = {
    put: async (key, value) => {
      values.set(key, value);
    },
    get: async (key) => values.get(key),
    list: async (prefix) => [...values.keys()].filter((key) => key.startsWith(prefix)),
    remove: async (key) => {
      values.delete(key);
    },
  };
  return { storage, values };
}

const about = (day: number) => ({
  kind: 'backup' as const,
  commit: 'abcdef0123456789abcdef0123456789abcdef01',
  bookmark: 'a-bookmark',
  migrations: [...migrations.keys()],
  now: new Date(Date.UTC(2026, 11, day)),
});

test('every table that ever was is either backed up or left out on purpose', async () => {
  const { d1, migrate } = databases().STEPS;
  const seen = new Set<string>();
  for (const [name, sql] of migrations) {
    await migrate(new Map([[name, sql]]));
    for (const table of await tablesPresent(queryLocally(d1))) seen.add(table);
  }

  expect([...seen].sort()).toEqual([...backedUp, ...leftOut].sort());
});

test('a backup in parts gives the same library back, search included', async () => {
  const query = queryLocally(databases().LIBRARY.d1);
  const { storage, values } = createStorage();
  const lines = await readLibraryRows(query);
  expect(lines).toHaveLength(3 + 1 + 1 + 1 + 1 + 2 + 2 + 2 + 1101 + 2202 + 1 + 2 + 1 + 2);

  const name = await writeBackup(storage, lines, about(1), 20_000);
  expect(values.size).toBeGreaterThan(5);
  expect(Math.max(...[...values.values()].map((value) => Buffer.byteLength(value)))).toBeLessThan(
    20_000,
  );
  const everything = [values.get(`${name}/manifest`), ...lines].join();
  for (const secret of ['credential-1', 'token-hash-1', 'setup-hash-1', 'app.example', 'key-1']) {
    expect(everything).not.toContain(secret);
  }

  // KV Free holds 1 GB, which is not enough for years of a library as plain text.
  const stored = [...values.values()].join('').length;
  expect(stored).toBeLessThan(lines.join('\n').length / 2);

  const backup = await readBackup(storage, name, wait);
  expect(backup.lines).toEqual(lines);
  const { d1, migrate } = databases().EMPTY;
  await migrate(migrations);
  await loadRows(queryLocally(d1), backup.lines);
  expect(await readLibraryRows(queryLocally(d1))).toEqual(lines);
  expect(await searchProblems(d1)).toEqual([]);
});

test('a database that gives fewer rows than it is asked for still gives them all', async () => {
  const query = queryLocally(databases().LIBRARY.d1);
  const stingy: Query = async (sql, parameters) => (await query(sql, parameters)).slice(0, 900);

  expect(await readLibraryRows(stingy)).toEqual(await readLibraryRows(query));
});

test('a table of more rows than a function takes parameters is read whole', async () => {
  const count = 130_000;
  const query: Query = async (sql, [last = 0] = []) => {
    if (sql === 'PRAGMA table_list') return [{ name: 'tags', type: 'table' }];
    if (sql.startsWith('PRAGMA')) return [{ name: 'id', pk: 1 }];
    const left = Math.min(1_000, count - Number(last));
    return Array.from({ length: left }, (_, index) => ({ id: Number(last) + index + 1 }));
  };

  expect(await readLibraryRows(query)).toHaveLength(count);
});

test('a backup from before they were compressed can still be read', async () => {
  const { storage, values } = createStorage();
  const line = '["tags",{"id":"1"}]';
  const name = await writeBackup(storage, [line], about(1));
  const manifest = JSON.parse(values.get(`${name}/manifest`) ?? '');
  const parts = [
    { key: `${name}/part-0001`, sha256: createHash('sha256').update(line).digest('hex') },
  ];
  values.set(`${name}/part-0001`, line);
  values.set(`${name}/manifest`, JSON.stringify({ ...manifest, format: 1, parts }));

  expect((await readBackup(storage, name, wait)).lines).toEqual([line]);

  values.set(`${name}/manifest`, JSON.stringify({ ...manifest, format: 3 }));
  await expect(readBackup(storage, name, wait)).rejects.toThrow('cannot read');
});

test('a part that is changed or missing is found out', async () => {
  const { storage, values } = createStorage();
  const name = await writeBackup(storage, ['["tags",{"id":"1"}]'], about(1));
  const key = `${name}/part-0001`;

  values.set(key, '["tags",{"id":"2"}]');
  await expect(readBackup(storage, name, wait)).rejects.toThrow('has changed');
  values.delete(key);
  await expect(readBackup(storage, name, wait)).rejects.toThrow('is not there');
});

test('waits for storage that does not know the backup yet', async () => {
  const { storage } = createStorage();
  const name = await writeBackup(storage, [], about(1));
  let asked = 0;
  const slow: Storage = {
    ...storage,
    get: async (key) => {
      asked += 1;
      return asked < 4 ? undefined : storage.get(key);
    },
  };

  expect((await readBackup(slow, name, wait)).lines).toEqual([]);
  expect(waits).toHaveLength(3);
});

test('runs that failed cannot push out the backups from before a change', async () => {
  const { storage, values } = createStorage();
  const write = (day: number) => writeBackup(storage, ['["tags",{"id":"1"}]'], about(day));
  const changed: string[] = [];
  const unchanged: string[] = [];
  for (let day = 1; day <= 6; day += 1) {
    const name = await write(day);
    changed.push(name);
    await markChanged(storage, name);
  }
  for (let day = 7; day <= 13; day += 1) unchanged.push(await write(day));
  // One that was never finished, and the one of the run that works in the end.
  values.delete(`${unchanged[6]}/manifest`);
  const last = await write(14);
  await markChanged(storage, last);
  await storage.put('passed', 'stays');

  await removeOldBackups(storage);

  expect(await listBackups(storage, 'backup')).toEqual([
    ...changed.slice(2),
    ...unchanged.slice(1, 6),
    last,
  ]);
  expect(values.has(`${unchanged[6]}/part-0001`)).toBe(false);
  expect(values.has('passed')).toBe(true);
});

test('the owner restores a backup into a new database, and never into one in use', async () => {
  const source = openRehearsal(databases().IN_USE);
  await source.start();
  source.commit({ 'migrations/9001_note.sql': 'ALTER TABLE tags ADD note text;' });
  await source.deploy();
  const target = openRehearsal(databases().RESTORED);
  const printed: string[] = [];
  const restoreInto = (world: typeof target, name?: string) =>
    restore({
      environment: { ...secrets, NEW_DATABASE_ID: secrets.D1_DATABASE_ID },
      plainEnvironment: {},
      name,
      repository: source.folder,
      fetch: world.fetch,
      run: world.run,
      wait,
      ask: async () => 'counterfoil-practice',
      print: (line) => printed.push(line),
    });

  await restoreInto(source);
  const [name = ''] = printed;
  expect(name).toMatch(/^backup\/2026-12-24T/);
  await expect(restoreInto(source, name)).rejects.toThrow('not empty');

  for (const [key, value] of source.kv) target.kv.set(key, value);
  await restoreInto(target, name);

  expect(printed.at(-1)).toMatch(/^Restored \d+ rows/);
  expect(await readLibraryRows(target.query)).toHaveLength(22);
  // The tables are those of the moment of the backup, so the next deployment brings the rest.
  expect(await target.query("SELECT * FROM d1_migrations WHERE name LIKE '9001%'")).toEqual([]);
  source.close();
  target.close();
});

describe('before anything is written', () => {
  let target: ReturnType<typeof openRehearsal>;
  let name: string;
  const printed: string[] = [];
  const questions: string[] = [];

  beforeAll(async () => {
    target = openRehearsal(databases().ASKED);
    const storage = createCloudflare(
      { accountId: secrets.CLOUDFLARE_ACCOUNT_ID, token: secrets.CLOUDFLARE_API_TOKEN },
      { fetch: target.fetch, wait },
    ).storage(secrets.BACKUPS_KV_ID);
    const line = '["tags",{"id":"1","name":"Invented","created_at":1,"updated_at":1}]';
    name = await writeBackup(storage, [line], about(1));
  });
  afterAll(() => target.close());
  beforeEach(() => {
    printed.length = 0;
    questions.length = 0;
    target.events.length = 0;
  });

  const restoreAnswering = (answer: (() => Promise<string>) | undefined) =>
    restore({
      environment: { ...secrets, NEW_DATABASE_ID: secrets.D1_DATABASE_ID },
      plainEnvironment: {},
      name,
      repository: target.folder,
      fetch: target.fetch,
      run: target.run,
      wait,
      ask:
        answer &&
        (async (question) => {
          questions.push(question);
          return answer();
        }),
      print: (line) => printed.push(line),
    });
  const tables = () => tablesPresent(target.query);

  test.for(['', 'counterfoil', 'COUNTERFOIL-PRACTICE', 'counterfoil-practice ', 'yes'])(
    'the answer "%s" writes nothing',
    async (answer) => {
      await expect(restoreAnswering(async () => answer)).rejects.toThrow('nothing was written');

      expect(printed).toEqual(['The target database is counterfoil-practice, with 0 tables.']);
      expect(questions).toEqual([expect.stringContaining('Type counterfoil-practice')]);
      expect(target.events).toEqual([]);
      expect(await tables()).toEqual([]);
    },
  );

  test('without a terminal it refuses, and asks Cloudflare for nothing', async () => {
    const asked = target.requests.length;

    await expect(restoreAnswering(undefined)).rejects.toThrow('in a terminal');

    expect(target.requests).toHaveLength(asked);
    expect(target.events).toEqual([]);
  });

  test('a database that is filled while the question waits is left as it is', async () => {
    const answer = async () => {
      await target.query('CREATE TABLE elsewhere (id text)');
      return 'counterfoil-practice';
    };

    await expect(restoreAnswering(answer)).rejects.toThrow('not empty');

    expect(target.events).toEqual([]);
    expect(await tables()).toEqual(['elsewhere']);
  });

  test('a database in use is named with its tables, and nothing is asked', async () => {
    await expect(restoreAnswering(async () => 'counterfoil-practice')).rejects.toThrow('not empty');

    expect(printed).toEqual(['The target database is counterfoil-practice, with 1 table.']);
    expect(questions).toEqual([]);
  });
});
