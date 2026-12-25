import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';
import { limits } from './limits.ts';
import { environment, openRehearsal, type Rehearsal, schedules, secrets } from './rehearsal.ts';

const addColumn = 'ALTER TABLE tags ADD note text;';
const addTable = 'CREATE TABLE changes_seen (id text PRIMARY KEY);';
const nothingFilledIn = Object.fromEntries(Object.keys(environment).map((name) => [name, '']));

// Each backup starts a database of its own, which takes seconds on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// One for each test, opened together because that takes a second however many there are.
const names = Array.from({ length: 80 }, (_, index) => `PRODUCTION_${index}`);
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
    ['paused', { AGENT_PAUSED: 'true' }, false, 'AGENT_PAUSED is set'],
    ['paused in another way', { AGENT_PAUSED: 'True' }, false, 'AGENT_PAUSED is set'],
    ['paused in one more way', { AGENT_PAUSED: '1' }, false, 'AGENT_PAUSED is set'],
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
    world.addForeignVersion();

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
  expect((await appliedNames()).at(-1)).toBe([...readMigrations('migrations').keys()].at(-1));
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

test.for([
  ['run again', {}],
  ['followed by words', { 'docs/example.md': 'Words' }],
] as [string, Record<string, string>][])(
  'a first deployment whose schedule was refused is not finished until it is set, when it is %s',
  async ([, files]) => {
    world.faults.deployStopsAt = 'schedule';
    expect((await world.deploy()).ok).toBe(false);
    if (Object.keys(files).length > 0) world.commit(files);
    // The site itself works, which must not be enough.
    const { ok, issue } = await world.deploy();
    expect(ok).toBe(false);
    expect(world.site.schedules).toEqual([]);

    world.faults.deployStopsAt = undefined;
    world.issues.push({ title: issue?.title ?? '', state: 'open' });
    if (world.liveCommit() !== world.versions.at(-1)?.commit) {
      // The words were rolled back to the first commit, which is no more finished than they are.
      expect((await world.deploy()).ok).toBe(false);
    }
    world.issues[0] = { title: issue?.title ?? '', state: 'closed' };
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.site.schedules).toEqual(schedules);

    world.events.length = 0;
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.events).toEqual([]);
  },
);

test('a pause that is over does not stop anything', async () => {
  await world.start();
  expect(await world.deploy({ AGENT_PAUSED: 'false' })).toEqual({ ok: true });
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
    'migrations/9001_note.sql': addColumn,
    'migrations/9002_drop.sql': 'ALTER TABLE stubs DROP COLUMN where_watched;',
  });

  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.events).toEqual([
    'live tests with 9002_drop.sql',
    'part',
    'backup',
    'migrate',
    'go live',
  ]);
  expect((await appliedNames()).slice(-2)).toEqual(['9001_note.sql', '9002_drop.sql']);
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
    world.commit({ 'migrations/9001_note.sql': addColumn });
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
      'migrations/9002_unique.sql': 'CREATE UNIQUE INDEX one_source ON titles (source);',
    });
    await stoppedBy('9002_unique.sql does not apply');
  });

  test('if a migration breaks something that the copy shows', async () => {
    world.commit({ 'migrations/9002_quiet.sql': 'DROP TRIGGER tags_search_update;' });
    await stoppedBy('The search index no longer follows tags');
  });

  test('if there is no longer enough time to finish or to go back', async () => {
    world.faults.minutesOfLiveTests = 40;
    await stoppedBy('too little time left');
  });

  test('if the environment points at a database that the live version does not use', async () => {
    const tables = await world.query('SELECT name FROM d1_migrations');
    expect(tables).not.toEqual([]);
    await world.query('ALTER TABLE d1_migrations RENAME TO d1_elsewhere');
    const live = world.liveCommit();
    expect(await world.deploy()).toEqual({ ok: false });
    expect(said()).toContain('D1_DATABASE_ID points at the wrong database');
    expect(world.events).toEqual([]);
    expect(world.liveCommit()).toBe(live);
  });

  test('if the copy does not hold the same rows as the library', async () => {
    // Production had this migration before it was changed, so only the copy has the trigger.
    await world.query("INSERT INTO d1_migrations (name) VALUES ('9000_stamp.sql')");
    world.commit({
      'migrations/9000_stamp.sql':
        'CREATE TRIGGER stamp AFTER INSERT ON tags BEGIN UPDATE tags SET updated_at = 99 WHERE id = NEW.id; END;',
    });
    await stoppedBy('does not give back the same rows of tags');
  });

  test('if the database has migrations that this commit lacks', async () => {
    await world.query("INSERT INTO d1_migrations (name) VALUES ('9000_other.sql')");
    await stoppedBy('has migrations that this commit lacks: 9000_other.sql');
  });

  test('if a new table is not said to be private or not', async () => {
    await world.query(addTable);
    await stoppedBy('does not say whether to back up: changes_seen');
  });
});

test('a database whose tables nobody can explain is left alone', async () => {
  await world.query(addTable);

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('no record of the migrations that made them');
  expect(world.events).toEqual([]);
});

test('too little time left stops a deployment without migrations too', async () => {
  const live = await world.start();
  world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
  world.faults.minutesOfBuild = 40;

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('too little time left');
  expect(world.liveCommit()).toBe(live);
});

test('old backups are removed once a deployment has worked, and not before', async () => {
  await world.start();
  const old = Array.from(
    { length: 6 },
    (_, index) => `backup/2020-01-0${index + 1}T00-00-00Z-abc1234`,
  );
  for (const name of old) {
    world.kv.set(`${name}/manifest`, '{}');
    world.kv.set(`${name}/changed`, 'yes');
  }
  const left = () => old.filter((name) => world.kv.has(`${name}/manifest`));
  world.commit({ 'migrations/9001_note.sql': addColumn });
  world.faults.deployStopsAt = 'upload';
  expect(await world.deploy()).toEqual({ ok: false });
  expect(left()).toEqual(old);

  world.faults.deployStopsAt = undefined;
  world.commit({ 'migrations/9002_note.sql': 'ALTER TABLE tags ADD other text;' });
  expect(await world.deploy()).toEqual({ ok: true });
  expect(left()).toEqual(old.slice(3));
});

test('a migration that fails in production leaves the old version, and says which were applied', async () => {
  const live = await world.start();
  world.commit({
    'migrations/9001_note.sql': addColumn,
    'migrations/9002_app.sql':
      'CREATE TABLE once (n integer CHECK (n = 0));\nINSERT INTO once SELECT count(*) FROM connected_apps;',
  });

  // The backup has no connected apps, so only production can refuse this.
  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain(
    'Applied: 9001_note.sql.\nFailed, and undone: 9002_app.sql.\nNot tried: none.',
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

test('an upload that lands after cf gave up is found, and undone', async () => {
  const live = await world.start();
  const late = world.commit({ 'src/worker.ts': 'export default { late: 1 };' });
  world.faults.deployStopsAt = 'too late';

  const { ok, issue } = await world.deploy();

  expect(ok).toBe(false);
  expect(world.versions).toHaveLength(2);
  expect(issue?.title).toContain(late.slice(0, 7));
  expect(world.liveCommit()).toBe(live);
});

test('another version that takes over after a rollback is not passed over', async () => {
  await world.start();
  const next = world.commit({ 'src/worker.ts': 'export default { broken: 1 };' });
  world.faults.brokenCommits.add(next);
  world.faults.takesOverAfterRollback = true;

  const { issue } = await world.deploy();

  expect(world.liveCommit()).toBe(next);
  expect(issue?.body).toContain('is not live');
});

test('a backup is marked before anything is migrated, and not if nothing was', async () => {
  await world.start();
  const marked = () => [...world.kv.keys()].some((key) => key.endsWith('/changed'));
  let before = false;
  world.faults.duringMigration = () => {
    before = marked();
    throw new Error('Refused');
  };
  world.commit({ 'migrations/9001_note.sql': addColumn });

  expect(await world.deploy()).toEqual({ ok: false });
  expect(before).toBe(true);
  expect(marked()).toBe(false);

  world.faults.duringMigration = () => {};
  expect(await world.deploy()).toEqual({ ok: true });
  expect(marked()).toBe(true);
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

describe('a run that was cut off after going live', () => {
  let old: string;
  let cut: string;
  beforeEach(async () => {
    old = await world.start();
    cut = world.commit({ 'src/worker.ts': 'export default { cut: 1 };' });
    world.faults.killedAfterUpload = true;
    await world.deploy();
    world.faults.killedAfterUpload = false;
    world.events.length = 0;
    expect(world.liveCommit()).toBe(cut);
  });

  test('is finished by the next one if it works, and is then what a later one goes back to', async () => {
    // It was stopped before the schedule was set, and nothing else would show that.
    world.site.schedules = [];
    expect(await world.deploy()).toEqual({ ok: true });
    expect(world.events).toEqual(['go live']);
    expect(world.site.schedules).toEqual(schedules);

    const next = world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
    world.faults.brokenCommits.add(next);
    expect((await world.deploy()).ok).toBe(false);
    expect(world.liveCommit()).toBe(cut);
  });

  test.for([
    ['run again', {}],
    ['followed by words', { 'docs/example.md': 'Words' }],
    ['followed by another change', { 'src/worker.ts': 'export default { bad: 1 };' }],
  ] as [string, Record<string, string>][])(
    'is undone if it does not work, when it is %s',
    async ([, files]) => {
      world.faults.brokenCommits.add(cut);
      if (Object.keys(files).length > 0) world.commit(files);

      const { ok, issue } = await world.deploy();

      expect(ok).toBe(false);
      expect(issue?.title).toBe(`Deployment of ${cut.slice(0, 7)} failed`);
      expect(world.liveCommit()).toBe(old);
      expect(world.events).toEqual(['roll back']);
    },
  );

  test('is undone even if Cloudflare will not say where it answers', async () => {
    world.faults.brokenCommits.add(cut);
    world.faults.busy = (path) => path.startsWith('/workers/domains');
    expect((await world.deploy()).issue).toBeDefined();
    expect(world.liveCommit()).toBe(old);
  });

  test('never brings back a newer version that somebody left', async () => {
    await world.deploy();
    world.faults.brokenCommits.add(old);
    world.deployAgain(1);

    const { ok, issue } = await world.deploy();

    expect(ok).toBe(false);
    // The one that was left is what holds back the next, and the one that serves is broken.
    expect(issue?.title).toContain(cut.slice(0, 7));
    expect(issue?.body).toContain(`${old.slice(0, 7)} is live, and fails its checks too`);
    expect(issue?.body).toContain('- /healthz answers 503 and not 200');
    expect(world.liveCommit()).toBe(old);
  });
});

test('going back never brings back a secret that was changed in the dashboard', async () => {
  await world.start();
  world.addForeignVersion();
  const changed = world.liveVersion();
  const cut = world.commit({ 'src/worker.ts': 'export default { cut: 1 };' });
  world.faults.killedAfterUpload = true;
  await world.deploy();
  expect(world.liveCommit()).toBe(cut);
  world.faults.killedAfterUpload = false;
  world.faults.brokenCommits.add(cut);

  expect((await world.deploy()).ok).toBe(false);

  expect(world.liveVersion()).toBe(changed);
});

test('a broken first deployment is said to be broken until a later commit works', async () => {
  const first = world.commit({ 'src/worker.ts': 'export default { first: 1 };' });
  world.faults.brokenCommits.add(first);
  expect((await world.deploy()).issue?.body).toContain('nothing to go back to');

  world.commit({ 'docs/example.md': 'Words' });
  const { ok, issue } = await world.deploy();
  expect(ok).toBe(false);
  expect(issue?.title).toContain(first.slice(0, 7));

  const fixed = world.commit({ 'src/worker.ts': 'export default { fixed: 1 };' });
  expect(await world.deploy()).toEqual({ ok: true });
  expect(world.liveCommit()).toBe(fixed);
  expect(world.versions.map((version) => version.secrets)).toEqual([['SETUP_TOKEN'], []]);
});

describe('an error after going live', () => {
  let old: string;
  beforeEach(async () => {
    old = await world.start();
    const next = world.commit({ 'src/worker.ts': 'export default { broken: 1 };' });
    world.faults.brokenCommits.add(next);
  });

  test('still ends in an issue if Cloudflare will not say what the rollback did', async () => {
    world.faults.busy = (path) =>
      path.endsWith('/deployments') && world.events.includes('roll back');

    const { ok, issue } = await world.deploy();

    expect(ok).toBe(false);
    expect(issue?.body).toContain('did not say which version is live');
    expect(world.liveCommit()).toBe(old);
  });

  test('still goes back if Cloudflare will not say what an unfinished upload did', async () => {
    world.faults.deployStopsAt = 'hostname';
    world.faults.busy = (path) =>
      path.endsWith('/deployments') && world.events.at(-1) === 'go live';

    const { ok, issue } = await world.deploy();

    expect(ok).toBe(false);
    expect(issue?.body).toContain('is live again');
    expect(world.liveCommit()).toBe(old);
  });
});

test('a site that hangs leaves time to go back', async () => {
  const old = await world.start();
  world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
  world.faults.siteHangs = true;
  const started = world.now();

  expect((await world.deploy()).ok).toBe(false);

  expect(world.liveCommit()).toBe(old);
  // Two rounds of checks, and the minute that a run starts with.
  expect(world.now() - started).toBeLessThan((2 * limits.site + 2) * 60_000);
});

test('a value cut by the limit on what is printed does not show its end', async () => {
  await world.start();
  world.commit({ 'src/worker.ts': 'export default { next: 1 };' });
  world.faults.deployStopsAt = 'upload';
  world.faults.cfSays = `${secrets.PUBLIC_ORIGIN}${'x'.repeat(2_990)}`;

  await world.deploy();

  expect(said()).toContain('xxx');
  expect(said()).not.toContain('example');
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

  test('running an older commit again does not hide that a newer one was rolled back', async () => {
    const old = await world.start();
    const newest = world.commit({ 'src/worker.ts': 'export default { newest: 1 };' });
    await world.deploy();
    world.deployAgain(1);

    world.checkOut(old);
    expect(await world.deploy()).toEqual({ ok: true });
    world.checkOut(newest);
    expect((await world.deploy()).issue?.title).toContain(newest.slice(0, 7));
    expect(world.liveCommit()).toBe(old);
  });

  test('a secret changed in the dashboard does not hide which commit is live', async () => {
    await world.start();
    world.addForeignVersion();
    const next = world.commit({ 'src/worker.ts': 'export default { next: 1 };' });

    expect(await world.deploy()).toEqual({ ok: true });

    expect(world.liveCommit()).toBe(next);
  });
});

test('no private value is printed, or handed to a program that has no need of it', async () => {
  await world.start();
  world.commit({ 'migrations/9001_note.sql': addColumn });
  world.faults.deployStopsAt = 'hostname';
  const everything = Object.values(secrets);
  world.faults.cfSays = `Refused: ${everything.join(' ')} ${encodeURIComponent(secrets.CONTACT_URL)}`;

  const { issue } = await world.deploy();

  const published = `${said()} ${JSON.stringify(issue)}`;
  expect(published).toContain('Refused: [private]');
  for (const value of [
    ...everything,
    'stubs.example',
    'connected.example',
    'second.example',
    'owner@',
    'Paper Lighthouse',
  ]) {
    expect(published).not.toContain(value);
  }
  for (const { command, env } of world.environmentsSeen) {
    const names = Object.keys(env).filter((name) => name in environment);
    const isBuild = command === 'pnpm build';
    expect(names).toEqual(
      command.startsWith('pnpm')
        ? isBuild
          ? ['WEB_ANALYTICS']
          : []
        : ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
    );
  }
});
