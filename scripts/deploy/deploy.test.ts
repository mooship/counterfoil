import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { environment, openRehearsal, type Rehearsal, secrets } from './rehearsal.ts';

const addColumn = 'ALTER TABLE tags ADD note text;';
const addTable = 'CREATE TABLE changes_seen (id text PRIMARY KEY);';
const nothingFilledIn = Object.fromEntries(Object.keys(environment).map((name) => [name, '']));

// Each backup starts a database of its own, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// One for each test, opened together because that takes a second however many there are.
const names = Array.from({ length: 40 }, (_, index) => `PRODUCTION_${index}`);
let databases: Awaited<ReturnType<typeof openLocalDatabases>>;
let world: Rehearsal;
beforeAll(async () => {
  databases = await openLocalDatabases(names);
});
afterAll(() => databases.close());
beforeEach(() => {
  const next = databases.databases[names.pop() ?? ''];
  if (!next) throw new Error('There are more tests than databases');
  world = openRehearsal(next);
});
afterEach(() => world.close());

const said = () => world.printed.join('\n');
const appliedNames = async () =>
  (await world.query('SELECT name FROM d1_migrations ORDER BY id')).map(({ name }) => name);

describe('before anything', () => {
  test.for([
    ['paused', { AGENT_PAUSED: 'true' }, false, 'AGENT_PAUSED is true'],
    ['not filled in', nothingFilledIn, true, 'not filled in yet'],
    ['half filled in', { OAUTH_KV_ID: '', TIME_ZONE: undefined }, false, 'OAUTH_KV_ID, TIME_ZONE'],
    ['given a wrong value', { D1_DATABASE_ID: 'counterfoil' }, false, 'invalid. Look at: D1_'],
  ] as const)('an environment that is %s changes nothing', async ([, changes, ok, message]) => {
    expect(await world.deploy(changes)).toEqual({ ok });

    expect(said()).toContain(message);
    expect(world.events).toEqual([]);
    expect(world.environmentsSeen).toEqual([]);
  });

  test('a hostname that something else uses is left alone', async () => {
    world.site.resolves = true;
    expect(await world.deploy()).toEqual({ ok: false });
    expect(said()).toContain('already used by something else');

    world.site.worker = 'another-worker';
    expect(await world.deploy()).toEqual({ ok: false });
    expect(world.events).toEqual([]);
  });

  test('a Worker that this workflow did not make is left alone', async () => {
    world.addVersion(undefined);

    expect(await world.deploy()).toEqual({ ok: false });

    expect(said()).toContain('nothing says which commit it runs');
    expect(world.events).toEqual([]);
  });

  test('a refusal by Cloudflare does not pass for a first deployment', async () => {
    const result = await world.deploy({ CLOUDFLARE_API_TOKEN: 'another-invented-token' });

    expect(result).toEqual({ ok: false });
    expect(said()).toContain('Authentication error [10000]');
    expect(world.events).toEqual([]);
  });
});

test('the first deployment makes the database, and sets the setup token', async () => {
  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.events).toEqual(['backup', 'migrate', 'go live']);
  expect(world.versions[0]?.secrets).toEqual(['SETUP_TOKEN']);
  expect((await appliedNames()).at(-1)).toBe('0005_connected_apps.sql');
});

test('a first deployment whose address could not be set is finished by running it again', async () => {
  world.faults.deployStopsAt = 'hostname';
  const { ok, issue } = await world.deploy();
  expect(ok).toBe(false);
  expect(issue?.body).toContain('nothing to go back to');

  world.faults.deployStopsAt = undefined;
  expect(await world.deploy()).toEqual({ ok: true });
  expect(world.site.worker).toBe('counterfoil');
});

test('without migrations there is no backup, and the token in Cloudflare is left as it is', async () => {
  await world.start();
  const next = world.commit({ 'src/worker.ts': 'export default { next: 1 };' });

  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.events).toEqual(['go live']);
  expect(world.versions.at(-1)?.secrets).toEqual([]);
  expect(world.liveCommit()).toBe(next);
});

test('several migrations wait for the live tests and one backup, and drop what is no longer used', async () => {
  await world.start();
  world.commit({
    'migrations/0006_note.sql': addColumn,
    'migrations/0007_drop.sql': 'ALTER TABLE stubs DROP COLUMN where_watched;',
  });

  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.events).toEqual([
    'live tests with 0007_drop.sql',
    'part',
    'backup',
    'migrate',
    'go live',
  ]);
  expect((await appliedNames()).slice(-2)).toEqual(['0006_note.sql', '0007_drop.sql']);
  expect(said()).toContain(
    'at bookmark 00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683',
  );
});

describe('nothing in production changes', () => {
  const stoppedBy = async (message: string) => {
    const live = world.liveCommit();
    const before = await appliedNames();
    expect(await world.deploy()).toEqual({ ok: false });
    expect(said()).toContain(message);
    expect(world.events).not.toContain('migrate');
    expect(world.events).not.toContain('go live');
    expect(await appliedNames()).toEqual(before);
    expect(world.liveCommit()).toBe(live);
  };

  beforeEach(async () => {
    await world.start();
    world.commit({ 'migrations/0006_note.sql': addColumn });
  });

  test('if the live version cannot work on the new schema', async () => {
    world.faults.liveTests = false;
    await stoppedBy('the commit that stopped using it has to be live first');
  });

  test('if storing the backup fails half way', async () => {
    world.faults.storePart = (key) => key.endsWith('/manifest');
    await stoppedBy('No more writes [10033]');
  });

  test('if the backup differs by one row', async () => {
    // A row that changes with its hash, as if the reading itself had gone wrong.
    world.faults.changeStored = (key, value) =>
      key.endsWith('/manifest') ? value : value.replace('Orchard Street', 'Orchard Lane');
    await stoppedBy('A part of the backup has changed');
  });

  test('if the library never holds still', async () => {
    world.faults.duringRead = async (sql) => {
      if (sql.includes('FROM "changes"'))
        await world.query('UPDATE tags SET updated_at = updated_at + 1');
    };
    await stoppedBy('kept changing');
  });

  test('if a migration fails on what is really in the library', async () => {
    world.commit({
      'migrations/0007_unique.sql': 'CREATE UNIQUE INDEX one_source ON titles (source);',
    });
    await stoppedBy('0007_unique.sql does not apply');
  });

  test('if a migration breaks something that the copy shows', async () => {
    world.commit({ 'migrations/0007_quiet.sql': 'DROP TRIGGER tags_search_update;' });
    await stoppedBy('The search index no longer follows tags');
  });

  test('if a new table is not said to be private or not', async () => {
    await world.query(addTable);
    await stoppedBy('does not say whether to back up: changes_seen');
  });
});

test('a migration that fails in production leaves the old version, and says which were applied', async () => {
  const live = await world.start();
  world.commit({
    'migrations/0006_note.sql': addColumn,
    'migrations/0007_app.sql':
      'CREATE TABLE once (n integer CHECK (n = 0));\nINSERT INTO once SELECT count(*) FROM connected_apps;',
  });

  // The backup has no connected apps, so only production can refuse this.
  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain(
    'Applied: 0006_note.sql.\nFailed, and undone: 0007_app.sql.\nNot tried: none.',
  );
  expect(world.events.at(-1)).toBe('migrate');
  expect(world.liveCommit()).toBe(live);
});

test('a version that cannot be uploaded leaves the old one', async () => {
  const live = await world.start();
  world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
  world.faults.deployStopsAt = 'upload';

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('The old version goes on serving.');
  expect(world.liveCommit()).toBe(live);
});

describe('a version that fails its checks', () => {
  let old: string;
  let broken: string;
  beforeEach(async () => {
    old = await world.start();
    broken = world.commit({ 'src/worker.ts': 'export default { broken: 1 };' });
    world.faults.brokenCommits.add(broken);
  });

  test('is rolled back, and nothing that holds it goes live until its issue is closed', async () => {
    const { ok, issue } = await world.deploy();
    expect(ok).toBe(false);
    expect(world.liveCommit()).toBe(old);
    expect(issue?.title).toBe(`Deployment of ${broken.slice(0, 7)} failed`);
    expect(issue?.body).toContain('- /healthz answers 503 and not 200');
    expect(issue?.body).toContain(`${old.slice(0, 7)} is live again`);

    // The issue may never have been opened, so the next run asks for it again.
    const next = world.commit({ 'src/worker.ts': 'export default { fixed: 1 };' });
    expect((await world.deploy()).issue?.title).toBe(issue?.title);
    expect(world.liveCommit()).toBe(old);

    world.issues.push({ title: issue?.title ?? '', state: 'open' });
    expect((await world.deploy()).ok).toBe(false);
    expect(world.liveCommit()).toBe(old);

    world.issues[0] = { title: issue?.title ?? '', state: 'closed' };
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.liveCommit()).toBe(next);
  });

  test('is said to be live still if the rollback fails', async () => {
    world.faults.rollback = true;

    const { ok, issue } = await world.deploy();

    expect(ok).toBe(false);
    expect(issue?.body).toContain(`**${broken.slice(0, 7)} is still live**`);
  });
});

describe('merges that are close together', () => {
  test('an older commit never replaces a newer one', async () => {
    const older = await world.start();
    const newer = world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
    await world.deploy();
    world.events.length = 0;

    world.checkOut(older);
    expect(await world.deploy()).toEqual({ ok: true });

    expect(said()).toContain('A newer commit is live already');
    expect(world.events).toEqual([]);
    expect(world.liveCommit()).toBe(newer);
  });

  test('documentation is not deployed, but brings along what an earlier run missed', async () => {
    const live = await world.start();
    world.commit({ 'docs/example.md': 'Words', 'src/app.test.ts': '' });
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.liveCommit()).toBe(live);

    world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
    const last = world.commit({ 'docs/example.md': 'More words' });
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.liveCommit()).toBe(last);
  });

  test('a commit that is live already is only checked, unless a setting has changed', async () => {
    const live = await world.start();
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.events).toEqual([]);

    expect(await world.deploy({ TIME_ZONE: 'Africa/Johannesburg' })).toEqual({ ok: true });
    expect(world.events).toEqual(['go live']);
    expect(world.liveCommit()).toBe(live);
  });

  test('a secret changed in the dashboard does not hide which commit is live', async () => {
    await world.start();
    world.addVersion(undefined);
    const next = world.commit({ 'src/worker.ts': 'export default { next: 1 };' });

    expect(await world.deploy()).toEqual({ ok: true });

    expect(world.liveCommit()).toBe(next);
  });
});

test('no private value is printed, or handed to a program that has no need of it', async () => {
  await world.start();
  world.commit({ 'migrations/0006_note.sql': addColumn });
  world.faults.deployStopsAt = 'hostname';
  const everything = Object.values(secrets);
  world.faults.wranglerSays = `Refused: ${everything.join(' ')} ${encodeURIComponent(secrets.CONTACT_URL)}`;

  const { issue } = await world.deploy();

  const published = `${said()} ${JSON.stringify(issue)}`;
  expect(published).toContain('Refused: [private]');
  for (const value of [...everything, 'stubs.example', 'owner@', 'Paper Lighthouse']) {
    expect(published).not.toContain(value);
  }
  for (const { command, env } of world.environmentsSeen) {
    const names = Object.keys(env).filter((name) => name in environment);
    expect(names).toEqual(
      command.startsWith('pnpm') ? [] : ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    );
  }
});
