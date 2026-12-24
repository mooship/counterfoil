import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openLocalDatabases } from '../local-d1.ts';
import { migrationProblems } from '../migrations/check.ts';
import { findDestructiveSql } from '../migrations/destructive-sql.ts';
import { type MigrationFiles, readMigrations } from '../migrations/history.ts';
import {
  differences,
  loadRows,
  queryLocally,
  readBackup,
  readLibraryRows,
  removeOldBackups,
  tablesPresent,
  writeBackup,
} from './backup.ts';
import { scriptsIn, siteProblems, waitForSite } from './check-site.ts';
import { type Cloudflare, createCloudflare, type Query } from './cloudflare.ts';
import type { Run } from './commands.ts';
import { failureIssue, type Issue, isIssueClosed } from './issue.ts';
import { checkLiveCode } from './live-tests.ts';
import { type LiveVersion, messageFor, readLiveVersion } from './live-version.ts';
import { decide } from './plan.ts';
import { createRedactor } from './redact.ts';
import type { Repository } from './repository.ts';
import {
  privateValues,
  productionConfig,
  readSettings,
  type Settings,
  settingsFingerprint,
} from './settings.ts';
import { Stopped } from './stopped.ts';
import { createWrangler, type Wrangler } from './wrangler.ts';

export type World = {
  /** Holds the owner's values, and whatever else the workflow gives. */
  environment: Record<string, string | undefined>;
  /** For programs that must see no secret. */
  plainEnvironment: Record<string, string>;
  repository: Repository;
  fetch: typeof fetch;
  run: Run;
  wait: (milliseconds: number) => Promise<void>;
  now: () => Date;
  /** Whether anything answers to this name on the internet. */
  resolves: (hostname: string) => Promise<boolean>;
  print: (line: string) => void;
};

export type Outcome = { ok: boolean; issue?: Issue };

type Job = {
  world: World;
  settings: Settings;
  say: (line: string) => void;
  worker: string;
  commit: string;
  cloudflare: Cloudflare;
  wrangler: Wrangler;
  migrations: MigrationFiles;
};

async function appliedMigrations(query: Query): Promise<string[]> {
  const found = await query("SELECT name FROM sqlite_master WHERE name = 'd1_migrations'");
  if (found.length === 0) return [];
  const rows = await query('SELECT name FROM d1_migrations ORDER BY id');
  return rows.map(({ name }) => String(name));
}

const only = (migrations: MigrationFiles, names: readonly string[]): MigrationFiles =>
  new Map([...migrations].filter(([name]) => names.includes(name)));

/**
 * Copies the library to the owner's own storage, reads it back from there, loads it into an
 * empty database and compares. Then it tries the new migrations on that copy. Nothing in
 * production has changed when this returns, or when it throws.
 */
async function backUp(job: Job, applied: readonly string[], pending: readonly string[]) {
  const { world, settings, say, cloudflare, commit, migrations } = job;
  const { query, bookmark } = cloudflare.database(settings.D1_DATABASE_ID);
  const storage = cloudflare.storage(settings.BACKUPS_KV_ID);

  if (applied.length === 0 && (await tablesPresent(query)).length > 0) {
    throw new Stopped('The database has tables, but no record of the migrations that made them.');
  }
  const lines = await readLibraryRows(query);
  const about = { commit, bookmark: await bookmark(), migrations: [...applied], now: world.now() };
  const name = await writeBackup(storage, lines, about);
  const backup = await readBackup(storage, name, world.wait);

  const { databases, close } = await openLocalDatabases(['COPY']);
  try {
    const { d1, migrate } = databases.COPY;
    const queryCopy = queryLocally(d1);
    await migrate(only(migrations, applied));
    await loadRows(queryCopy, backup.lines);
    const different = differences(lines, await readLibraryRows(queryCopy));
    if (different.length > 0) {
      throw new Stopped(`The backup does not give back the same rows of ${different.join(', ')}.`);
    }
    say(`The backup ${name} was read back and matches the library.`);

    const destructive = pending.flatMap((file) => findDestructiveSql(migrations.get(file) ?? ''));
    const problems = await migrationProblems(databases.COPY, migrations, destructive);
    if (problems.length > 0) {
      // How many rows there are is the owner's business.
      const listed = problems.map((problem) => problem.replaceAll(/\b\d+\b/g, 'some')).join('\n');
      throw new Stopped(`The migrations do harm to a copy of the library.\n${listed}`);
    }
    say('The migrations work on a copy of the library.');
  } finally {
    await close();
  }
}

async function migrateProduction(job: Job, pending: readonly string[]): Promise<void> {
  const { settings, say, cloudflare, wrangler, migrations } = job;
  const { query, bookmark } = cloudflare.database(settings.D1_DATABASE_ID);
  // Whoever has only this cannot use it without the owner's account.
  say(`The database just before the migrations is at bookmark ${await bookmark()}`);
  const { ok, output } = await wrangler.migrate(migrations);
  const applied = await appliedMigrations(query);
  const missing = pending.filter((name) => !applied.includes(name));
  if (ok && missing.length === 0) {
    say(`Applied ${pending.join(', ')}.`);
    return;
  }
  const done = pending.filter((name) => applied.includes(name));
  throw new Stopped(
    `A migration failed, and the old version goes on serving.\nApplied: ${done.join(', ') || 'none'}.\nFailed, and undone: ${missing[0] ?? 'none'}.\nNot tried: ${missing.slice(1).join(', ') || 'none'}.\n\n${output.slice(-3000)}`,
  );
}

async function rollBack(job: Job, live: LiveVersion): Promise<string> {
  const { world, settings, say, cloudflare, wrangler, commit, worker } = job;
  const failed = `**${commit.slice(0, 7)} is still live**, because the rollback failed. This needs somebody now.`;
  const { ok, output } = await wrangler.rollBack(live.versionId, `Instead of ${commit}`);
  if (!ok) say(output.slice(-3000));
  // What Cloudflare serves counts, whatever Wrangler says.
  const now = (await cloudflare.deployments(worker))[0]?.versions[0]?.version_id;
  if (now !== live.versionId) {
    say('The rollback failed.');
    return failed;
  }
  const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, []);
  const problems = await waitForSite(look, world.wait, 18);
  const state = `${live.commit.slice(0, 7)} is live again. The database was not changed back.`;
  say(state);
  return problems.length === 0
    ? state
    : `${state}\n\nIt fails too, so the cause may be outside the code:\n\n${problems.map((problem) => `- ${problem}`).join('\n')}`;
}

async function goLive(job: Job, live: LiveVersion | undefined): Promise<Outcome> {
  const { world, settings, say, cloudflare, wrangler, commit, worker } = job;
  const message = messageFor({ commit, settings: settingsFingerprint(settings) });
  // Later the owner changes it in Cloudflare (docs/recovering-access.md), which must win.
  const secrets = live ? undefined : { SETUP_TOKEN: settings.SETUP_TOKEN };
  const { ok, output } = await wrangler.deploy(message, secrets);
  if (!ok) {
    say(`Wrangler could not finish the deployment.\n${output.slice(-3000)}`);
    const { live: now } = await readLiveVersion(cloudflare, worker);
    // The code goes live before its address is set, so a failure does not mean that nothing changed.
    if (now?.versionId === live?.versionId) {
      say(live ? 'The old version goes on serving.' : 'Nothing is live.');
      return { ok: false };
    }
  }

  const page = readFileSync(join(world.repository.folder, 'dist/client/index.html'), 'utf8');
  const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, scriptsIn(page));
  // A new address needs a certificate first, which can take a while.
  const problems = ok
    ? await waitForSite(look, world.wait, live ? 18 : 90)
    : ['Wrangler put the code live, but could not finish'];
  if (problems.length === 0) {
    say(`${commit.slice(0, 7)} is live, and every check passes.`);
    return { ok: true };
  }
  for (const problem of problems) say(`Failed: ${problem}.`);
  const state = live
    ? await rollBack(job, live)
    : 'This was the first deployment, so there is nothing to go back to.';
  return { ok: false, issue: failureIssue({ commit, problems, state }) };
}

async function whatToDo(job: Job, live: LiveVersion | undefined, rolledBack: string | undefined) {
  const { world, settings, cloudflare, commit, worker, migrations } = job;
  const { repository, environment } = world;
  const applied = await appliedMigrations(cloudflare.database(settings.D1_DATABASE_ID).query);
  const relation = live ? repository.relationTo(live.commit, commit) : 'newer';
  const pending = [...migrations.keys()].filter((name) => !applied.includes(name));

  const hostname = new URL(settings.PUBLIC_ORIGIN).hostname;
  const owner = await cloudflare.workerAt(hostname);
  // Wrangler takes an address away from another Worker or DNS record without asking.
  if (owner ? owner !== worker : await world.resolves(hostname)) {
    throw new Stopped('The hostname in PUBLIC_ORIGIN is already used by something else.');
  }

  const holdsRolledBack = rolledBack !== undefined && repository.contains(commit, rolledBack);
  const isNoticed =
    holdsRolledBack &&
    (await isIssueClosed(
      world.fetch,
      {
        repository: environment['GITHUB_REPOSITORY'] ?? '',
        token: environment['GITHUB_TOKEN'] ?? '',
      },
      rolledBack,
    ));

  const decision = decide({
    settings: settingsFingerprint(settings),
    live,
    relation,
    changedFiles: live ? repository.changedFiles(live.commit, commit) : [],
    pending,
    hostnameIsOurs: owner === worker,
    rolledBack: !holdsRolledBack ? 'no' : isNoticed ? 'noticed' : 'unnoticed',
  });

  // An older commit knows nothing of newer migrations, and has nothing to do anyway.
  const unknown = applied.filter((name) => !migrations.has(name));
  if (unknown.length > 0 && relation !== 'older') {
    throw new Stopped(`The database has migrations that this commit lacks: ${unknown.join(', ')}.`);
  }
  return { ...decision, applied, pending };
}

async function work(job: Job): Promise<Outcome> {
  const { world, settings, say, cloudflare, commit, worker, migrations } = job;
  const { live, rolledBack } = await readLiveVersion(cloudflare, worker);
  const { action, reason, applied, pending } = await whatToDo(job, live, rolledBack);
  say(`Live: ${live?.commit.slice(0, 7) ?? 'nothing yet'}. This commit: ${commit.slice(0, 7)}.`);
  say(reason);

  if (action === 'skip') return { ok: true };
  if (action === 'stop') return { ok: false };
  if (action === 'hold' && rolledBack) {
    // Opened again if it is missing, as after a rollback by hand.
    const problems = ['Somebody or something rolled it back, so it was not put live again'];
    const state = `${live?.commit.slice(0, 7)} is live.`;
    return { ok: false, issue: failureIssue({ commit: rolledBack, problems, state }) };
  }
  if (action === 'check') {
    const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, []);
    const problems = await waitForSite(look, world.wait, 18);
    for (const problem of problems) say(`Failed: ${problem}.`);
    if (problems.length === 0) say('Every check passes.');
    return { ok: problems.length === 0 };
  }

  const { folder } = world.repository;
  const environment = world.plainEnvironment;
  const build = await world.run('pnpm', ['build'], { cwd: folder, env: environment });
  if (!build.ok) throw new Stopped(`The app could not be built.\n${build.output.slice(-3000)}`);
  if (pending.length > 0) {
    say(`Migrations to apply: ${pending.join(', ')}.`);
    if (live && live.commit !== commit) {
      const { run } = world;
      const options = { repository: folder, live: live.commit, migrations, run, environment };
      await checkLiveCode(options);
      say('The live version works on the new schema.');
    }
    await backUp(job, applied, pending);
    await migrateProduction(job, pending);
  }

  const outcome = await goLive(job, live);
  if (outcome.ok && pending.length > 0) {
    await removeOldBackups(cloudflare.storage(settings.BACKUPS_KV_ID)).catch(() =>
      say('Old backups could not be removed. The next deployment with a migration tries again.'),
    );
  }
  return outcome;
}

/** Puts the checked-out commit live, or says why not. Everything that is printed is public. */
export async function deploy(world: World): Promise<Outcome> {
  const { environment, repository, print } = world;
  const redact = createRedactor([...privateValues(environment), environment['GITHUB_TOKEN'] ?? '']);
  const say = (line: string) => print(redact(line));
  try {
    if (environment['AGENT_PAUSED'] === 'true') {
      throw new Stopped('AGENT_PAUSED is true. Run this again once the owner has resumed work.');
    }
    const result = readSettings(environment);
    if (result.state === 'absent') {
      say('The production environment is not filled in yet, so there is nowhere to deploy to.');
      return { ok: true };
    }
    if (result.state !== 'ready') {
      throw new Stopped(
        `The production environment is ${result.state}. Look at: ${result.names.join(', ')}.`,
      );
    }

    const { settings } = result;
    const { folder } = repository;
    const account = {
      accountId: settings.CLOUDFLARE_ACCOUNT_ID,
      token: settings.CLOUDFLARE_API_TOKEN,
    };
    return await work({
      world,
      settings,
      say,
      worker: productionConfig(folder, settings, '').name,
      commit: repository.head(),
      cloudflare: createCloudflare(account, world),
      wrangler: createWrangler({
        repository: folder,
        account,
        configure: (migrationsFolder) => productionConfig(folder, settings, migrationsFolder),
        run: world.run,
        environment: world.plainEnvironment,
      }),
      migrations: readMigrations(join(folder, 'migrations')),
    });
  } catch (error) {
    say(`Stopped. ${error instanceof Error ? error.message : 'Something threw no error.'}`);
    return { ok: false };
  }
}
