import { existsSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { openLocalDatabases } from '../local-d1.ts';
import { git, readMigrations } from '../migrations/history.ts';
import { openRehearsal, type Rehearsal, schedules, secrets } from './rehearsal.ts';

// The real `cf` runs in all of these, against a stand-in for Cloudflare on this computer. It
// takes a second or two each time, so the other rehearsals imitate it.
vi.setConfig({ testTimeout: 60_000 });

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
  await world.useRealCf();
});
afterEach(() => {
  const said = world.printed.join('\n');
  const isPrivate = Object.values(secrets).filter((value) => said.includes(value));
  const left = world.privateFolders.filter((folder) => existsSync(folder));
  const changed = git(world.folder, 'status', '--porcelain');
  world.close();
  expect({ isPrivate, left, changed }).toEqual({ isPrivate: [], left: [], changed: '' });
});

const said = () => world.printed.join('\n');
const next = (text = 'next') => world.commit({ 'src/worker.ts': `export default '${text}';` });
/** What `cf` asked for that could make something new in the account, besides the Worker. */
const made = () =>
  world.requests.filter((one) => /^(POST|PUT) .*\/(d1\/database|namespaces)$/.test(one));
const uploads = () =>
  world.requests.filter((one) => /^(PUT|POST) .*(excludeScript|\/versions\?)/.test(one));

test('a first deployment makes the tables, sends the setup token and takes the hostname', async () => {
  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.events).toEqual(['backup', 'migrate', 'go live']);
  const applied = await world.query('SELECT name FROM d1_migrations ORDER BY id');
  expect(applied.map(({ name }) => name)).toEqual([...readMigrations('migrations').keys()]);
  expect(world.site.worker).toBe('counterfoil');

  const [version] = world.versions;
  expect(version?.setupToken).toBe(secrets.SETUP_TOKEN);
  expect(version?.secrets).toEqual(['SETUP_TOKEN']);
  expect(version?.upload.bindings).toEqual(
    expect.arrayContaining([
      { name: 'DB', type: 'd1', database_id: secrets.D1_DATABASE_ID },
      { name: 'OAUTH_KV', type: 'kv_namespace', namespace_id: secrets.OAUTH_KV_ID },
      { name: 'PUBLIC_ORIGIN', type: 'plain_text', text: secrets.PUBLIC_ORIGIN },
      { name: 'WEB_ANALYTICS', type: 'plain_text', text: 'off' },
    ]),
  );
  expect(version?.upload.assets?.config?._headers).toContain('Content-Security-Policy');
  // Nor does it ask about the user, the zone or anything else that the token does not cover.
  expect(world.requests.filter((one) => one.includes('zones') || one.includes('user'))).toEqual([]);
  expect(made()).toEqual([]);
});

test('a second one brings only code, and keeps the token that was changed in between', async () => {
  await world.deploy();
  world.changeInDashboard({ token: 'a new token' });
  const commit = next();

  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.liveCommit()).toBe(commit);
  const version = world.versions.at(-1);
  expect(version?.secrets).toEqual([]);
  expect(version?.upload.bindings).toContainEqual({ name: 'SETUP_TOKEN', type: 'inherit' });
  expect(version?.setupToken).toBe('a new token');
  expect(world.events.filter((event) => event === 'migrate')).toHaveLength(1);
  const [command] = world.environmentsSeen
    .map((one) => one.command)
    .filter((one) => one.includes('--prebuilt'))
    .slice(-1);
  expect(command).toContain('--no-provision');
  expect(command).not.toContain('--force');
});

test('an upload is refused if the token is gone, and the old version goes on', async () => {
  await world.deploy();
  const live = world.liveVersion();
  for (const version of world.versions) version.setupToken = undefined;
  next();

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('SETUP_TOKEN');
  expect(said()).toContain('The old version goes on serving.');
  expect(world.liveVersion()).toBe(live);
});

test('a migration that fails is undone, the next is not tried and nothing goes live', async () => {
  await world.deploy();
  const live = world.liveCommit();
  world.commit({
    'migrations/9001_note.sql': 'ALTER TABLE tags ADD note text;',
    // The backup has no connected apps, so only production can refuse this.
    'migrations/9002_app.sql':
      'CREATE TABLE once (n integer CHECK (n = 0));\nINSERT INTO once SELECT count(*) FROM connected_apps;',
    'migrations/9003_last.sql': 'ALTER TABLE tags ADD last text;',
  });
  await world.query(
    "INSERT INTO connected_apps (id, client_id, client_name, redirect_host, scopes, expires_at, created_at, updated_at) VALUES ('1', '1', 'App', 'app.example', '[]', 1, 1, 1)",
  );

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain(
    'Applied: 9001_note.sql.\nFailed, and undone: 9002_app.sql.\nNot tried: 9003_last.sql.',
  );
  expect(said()).toContain('CHECK constraint failed');
  expect(await world.query("SELECT name FROM sqlite_master WHERE name = 'once'")).toEqual([]);
  expect(world.liveCommit()).toBe(live);
});

test('a version that fails its checks is rolled back', async () => {
  await world.deploy();
  const live = world.liveVersion();
  world.faults.brokenCommits.add(next());

  const { ok, issue } = await world.deploy();

  expect(ok).toBe(false);
  expect(world.liveVersion()).toBe(live);
  expect(issue?.body).toContain('is live again');
  expect(issue?.body).not.toContain('setup token');
  expect(world.requests.filter((one) => one.includes('force='))).toEqual([]);
});

test('so is one that was uploaded without the headers of its pages', async () => {
  await world.deploy();
  const live = world.liveVersion();
  next();
  world.faults.buildLosesHeaders = true;

  const { issue } = await world.deploy();

  expect(issue?.body).toContain('/ lacks Content-Security-Policy');
  expect(world.liveVersion()).toBe(live);
});

test('with analytics on, the pages keep their own policy, and going back to them works', async () => {
  const settings = { WEB_ANALYTICS: 'on' };
  await world.deploy();
  expect(await world.deploy(settings)).toEqual({ ok: true });
  const live = world.liveVersion();
  expect(world.versions.at(-1)?.upload.assets?.config?._headers).toContain('cloudflareinsights');
  expect(await world.deploy(settings)).toEqual({ ok: true });

  // Built with the other setting than the one that the owner has chosen since.
  world.faults.brokenCommits.add(next());
  const { issue } = await world.deploy();
  expect(world.liveVersion()).toBe(live);
  expect(issue?.body).toContain('is live again');
  expect(issue?.body).not.toContain('It fails too');
});

test.for(['on', 'off'])(
  'pages with the policy of the other setting than %s are rolled back',
  async (WEB_ANALYTICS) => {
    await world.deploy();
    const live = world.liveVersion();
    next();
    world.faults.buildMistakesPolicy = true;

    const { issue } = await world.deploy({ WEB_ANALYTICS });

    expect(issue?.body).toContain('/ lacks Content-Security-Policy');
    expect(world.liveVersion()).toBe(live);
  },
);

test('going back past a changed token is refused once, then done, and the owner is told', async () => {
  await world.deploy();
  const live = world.liveVersion();
  world.faults.brokenCommits.add(next());
  world.faults.rollback = true;
  expect((await world.deploy()).issue?.body).toContain('is still live');
  world.faults.rollback = false;
  world.changeInDashboard({ token: 'a new token' });
  world.requests.length = 0;

  const { issue } = await world.deploy();

  expect(world.liveVersion()).toBe(live);
  expect(issue?.body).toContain('It brought back the setup token that it had.');
  expect(world.requests.filter((one) => /^POST .*\/deployments/.test(one))).toEqual([
    'POST /workers/scripts/counterfoil/deployments',
    'POST /workers/scripts/counterfoil/deployments?force=true',
  ]);
});

test('storage that is missing stops the upload, and none is made in its place', async () => {
  await world.deploy();
  const live = world.liveVersion();
  world.faults.missingResources.add(secrets.OAUTH_KV_ID);
  next();

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('What the binding OAUTH_KV needs was not found.');
  expect(world.liveVersion()).toBe(live);
  expect(made()).toEqual([]);
});

test('a database that is missing stops everything', async () => {
  world.faults.missingResources.add(secrets.D1_DATABASE_ID);

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('The database was not found.');
  expect(world.events).toEqual([]);
  expect(made()).toEqual([]);
});

test('a setting that somebody changed in Cloudflare is named, and not replaced', async () => {
  await world.deploy();
  world.changeInDashboard({ variables: { CONTACT_URL: 'https://by-hand.example/private' } });
  const live = world.liveVersion();
  const before = uploads().length;
  next();

  expect(await world.deploy()).toEqual({ ok: false });

  expect(said()).toContain('Different: CONTACT_URL.');
  expect(said()).not.toContain('by-hand');
  expect(world.liveVersion()).toBe(live);
  expect(uploads()).toHaveLength(before);
});

test('so is one that changed in GitHub, if the token was changed in Cloudflare before that', async () => {
  await world.deploy();
  world.changeInDashboard({ token: 'a new token' });

  expect(await world.deploy({ TIME_ZONE: 'Africa/Johannesburg' })).toEqual({ ok: false });
  expect(said()).toContain('Different: TIME_ZONE.');

  // What docs/deploying.md says to do.
  world.changeInDashboard({ variables: { TIME_ZONE: 'Africa/Johannesburg' } });
  expect(await world.deploy({ TIME_ZONE: 'Africa/Johannesburg' })).toEqual({ ok: true });
  expect(world.versions.at(-1)?.setupToken).toBe('a new token');
});

test('a refused schedule fails the first deployment, and running it again sets it', async () => {
  world.faults.deployStopsAt = 'schedule';
  expect((await world.deploy()).ok).toBe(false);
  expect(said()).toContain('cf could not finish the deployment.');
  world.faults.deployStopsAt = undefined;

  expect(await world.deploy()).toEqual({ ok: true });

  expect(world.site.schedules).toEqual(schedules);
});

test('going back leaves the new hostname in place, and a later run can bring back the old', async () => {
  await world.deploy();
  const live = world.liveVersion();
  world.faults.withoutCertificate.add('new.example');

  const { ok, issue } = await world.deploy({ PUBLIC_ORIGIN: 'https://new.example' });

  expect(ok).toBe(false);
  expect(issue?.body).toContain('/healthz does not answer');
  expect(world.liveVersion()).toBe(live);
  expect(world.site.hostnames).toEqual(['new.example']);

  // Both ways out that docs/deploying.md gives.
  expect(await world.deploy()).toEqual({ ok: true });
  expect(world.site.hostnames).toEqual(['stubs.example']);
  await world.deploy({ PUBLIC_ORIGIN: 'https://new.example' });
  world.faults.withoutCertificate.clear();
  expect(await world.deploy({ PUBLIC_ORIGIN: 'https://new.example' })).toEqual({ ok: true });
});

test('a warning is shown even if the deployment works', async () => {
  await world.deploy();
  world.faults.otherSettings = true;
  next();

  expect(await world.deploy()).toEqual({ ok: true });

  expect(said()).toMatch(/^cf warned.*\n▲ .*Could not apply/m);
});
