import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openLocalDatabases } from '../local-d1.ts';
import { migrationProblems } from '../migrations/check.ts';
import { findDestructiveSql } from '../migrations/destructive-sql.ts';
import { type MigrationFiles, readMigrations } from '../migrations/history.ts';
import {
  differences,
  loadRows,
  markChanged,
  queryLocally,
  readBackup,
  readLibraryRows,
  removeOldBackups,
  tablesPresent,
  unmarkChanged,
  writeBackup,
} from './backup.ts';
import { scriptsIn, siteProblems, waitForSite } from './check-site.ts';
import { type Cloudflare, createCloudflare, type Query, type Storage } from './cloudflare.ts';
import type { Run } from './commands.ts';
import { failureIssue, type Issue, isIssueClosed } from './issue.ts';
import { limits } from './limits.ts';
import { checkLiveCode } from './live-tests.ts';
import {
  type LiveVersion,
  messageFor,
  readIfLive,
  readLiveVersion,
  servingVersion,
} from './live-version.ts';
import { isSameCode, readPassed, recordPassed } from './passed.ts';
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
  /** The end of what a program said, fit to be printed. */
  quote: (output: string) => string;
  startedAt: number;
  worker: string;
  commit: string;
  cloudflare: Cloudflare;
  wrangler: Wrangler;
  migrations: MigrationFiles;
  /** The owner's own, which the app cannot reach. */
  storage: Storage;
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
async function backUp(
  job: Job,
  applied: readonly string[],
  pending: readonly string[],
): Promise<string> {
  const { world, settings, say, cloudflare, storage, commit, migrations } = job;
  const { query, bookmark } = cloudflare.database(settings.D1_DATABASE_ID);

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
    return name;
  } finally {
    await close();
  }
}

/** Nothing starts to change that could not also be finished, or undone, before GitHub ends the job. */
function requireTime({ world, startedAt }: Job): void {
  if (world.now().getTime() - startedAt > limits.beforeChanging * 60_000) {
    throw new Stopped('There is too little time left to finish or to go back. Run this again.');
  }
}

async function migrateProduction(
  job: Job,
  pending: readonly string[],
  backup: string,
): Promise<void> {
  const { settings, say, quote, cloudflare, storage, wrangler, migrations } = job;
  const { query, bookmark } = cloudflare.database(settings.D1_DATABASE_ID);
  requireTime(job);
  // Whoever has only this cannot use it without the owner's account.
  say(`The database just before the migrations is at bookmark ${await bookmark()}`);
  // Before, because a run can be cut off in the middle of it.
  await markChanged(storage, backup);
  const { ok, output } = await wrangler.migrate(migrations);
  const applied = await appliedMigrations(query).catch(() => undefined);
  if (applied && !pending.some((name) => applied.includes(name))) {
    // It holds nothing that is gone, and must not push out one that does.
    await unmarkChanged(storage, backup).catch(() => say('The backup stays marked as needed.'));
  }
  if (!applied) {
    throw new Stopped(
      'Cloudflare did not say which migrations were applied. The old version goes on serving. Run this again.',
    );
  }
  const missing = pending.filter((name) => !applied.includes(name));
  if (ok && missing.length === 0) {
    say(`Applied ${pending.join(', ')}.`);
    return;
  }
  const done = pending.filter((name) => applied.includes(name));
  throw new Stopped(
    `A migration failed, and the old version goes on serving.\nApplied: ${done.join(', ') || 'none'}.\nFailed, and undone: ${missing[0] ?? 'none'}.\nNot tried: ${missing.slice(1).join(', ') || 'none'}.\n\n${quote(output)}`,
  );
}

const short = (commit: string) => commit.slice(0, 7);
const listed = (problems: readonly string[]) =>
  problems.map((problem) => `- ${problem}`).join('\n');

/** Never throws, because what it returns goes into the issue. */
async function rollBack(job: Job, from: string, to: LiveVersion): Promise<string> {
  const { world, settings, say, quote, cloudflare, wrangler, worker } = job;
  const { ok, output } = await wrangler
    .rollBack(to.versionId, `Instead of ${from}`)
    .catch(() => ({ ok: false, output: 'Wrangler could not be started.' }));
  if (!ok) say(quote(output));
  // What Cloudflare serves counts, whatever Wrangler says.
  const serving = await servingVersion(cloudflare, worker).catch(() => 'unknown');
  if (serving === 'unknown') {
    return `**Somebody has to look.** The way back to ${short(to.commit)} was asked for, but Cloudflare did not say which version is live.`;
  }
  if (serving !== to.versionId) {
    say('The rollback failed.');
    return `**${short(from)} is still live**, because the rollback failed. This needs somebody now.`;
  }
  const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, []);
  const problems = await waitForSite(look, world, limits.site);
  // An upload that Wrangler had given up on could have landed since.
  if ((await servingVersion(cloudflare, worker).catch(() => serving)) !== to.versionId) {
    say('Another version has taken its place.');
    return `**${short(to.commit)} is not live**, though it was for a moment. Another version took its place. This needs somebody now.`;
  }
  const state = `${short(to.commit)} is live again. The database was not changed back.`;
  say(state);
  return problems.length === 0
    ? state
    : `${state}\n\nIt fails too, so the cause may be outside the code:\n\n${listed(problems)}`;
}

/** Goes back if there is something to go back to. Either way it ends in an issue. */
async function giveUp(
  job: Job,
  commit: string,
  problems: readonly string[],
  fallback: LiveVersion | undefined,
): Promise<Outcome> {
  for (const problem of problems) job.say(`Failed: ${problem}.`);
  const state = fallback
    ? await rollBack(job, commit, fallback)
    : 'No earlier version has passed its checks, so there is nothing to go back to.';
  return { ok: false, issue: failureIssue({ commit, problems, state }) };
}

/** Until this is written the version counts as unfinished, and the next run checks it again. */
async function record({ storage, say }: Job, version: LiveVersion | undefined): Promise<void> {
  try {
    if (version) await recordPassed(storage, version);
  } catch {
    say('That it passed could not be recorded, so the next run checks it again.');
  }
}

async function goLive(
  job: Job,
  live: LiveVersion | undefined,
  fallback: LiveVersion | undefined,
  isNewAddress: boolean,
): Promise<Outcome> {
  const { world, settings, say, quote, cloudflare, wrangler, commit, worker } = job;
  const page = readFileSync(join(world.repository.folder, 'dist/client/index.html'), 'utf8');
  const origin = { commit, settings: settingsFingerprint(settings) };
  // Later the owner changes it in Cloudflare (docs/recovering-access.md), which must win.
  const secrets = live ? undefined : { SETUP_TOKEN: settings.SETUP_TOKEN };
  const { ok, output } = await wrangler.deploy(messageFor(origin), secrets);
  if (!ok) {
    say(`Wrangler could not finish the deployment.\n${quote(output)}`);
    // The code goes live before its address is set, so a failure does not mean that nothing changed.
    // What it had sent when it was stopped may also land a little later.
    const isUnchanged = async () =>
      (await servingVersion(cloudflare, worker).catch(() => 'unknown')) === live?.versionId;
    let nothingChanged = await isUnchanged();
    if (nothingChanged) {
      await world.wait(60_000);
      nothingChanged = await isUnchanged();
    }
    if (nothingChanged) {
      say(live ? 'The old version goes on serving.' : 'Nothing is live.');
      return { ok: false };
    }
    return giveUp(job, commit, ['Wrangler could not finish putting it live'], fallback);
  }

  const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, scriptsIn(page));
  const problems = await waitForSite(look, world, isNewAddress ? limits.newSite : limits.site);
  if (problems.length > 0) return giveUp(job, commit, problems, fallback);
  say(`${short(commit)} is live, and every check passes.`);
  const version = await readIfLive(cloudflare, worker, origin).catch(() => undefined);
  if (!version) say('Cloudflare did not say so itself, so the next run checks it again.');
  await record(job, version);
  return { ok: true };
}

async function whatToDo(job: Job, live: LiveVersion | undefined, rolledBack: string | undefined) {
  const { world, settings, cloudflare, commit, worker, migrations } = job;
  const { repository, environment } = world;
  const applied = await appliedMigrations(cloudflare.database(settings.D1_DATABASE_ID).query);
  if (live && applied.length === 0) {
    throw new Stopped(
      'A version is live, but no migration was ever applied to this database. D1_DATABASE_ID points at the wrong database.',
    );
  }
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

  const hostnameIsOurs = owner === worker;
  const decision = decide({
    settings: settingsFingerprint(settings),
    live,
    relation,
    changedFiles: live ? repository.changedFiles(live.commit, commit) : [],
    pending,
    hostnameIsOurs,
    rolledBack: !holdsRolledBack ? 'no' : isNoticed ? 'noticed' : 'unnoticed',
  });

  // An older commit knows nothing of newer migrations, and has nothing to do anyway.
  const unknown = applied.filter((name) => !migrations.has(name));
  if (unknown.length > 0 && relation !== 'older') {
    throw new Stopped(`The database has migrations that this commit lacks: ${unknown.join(', ')}.`);
  }
  return { ...decision, applied, pending, hostnameIsOurs };
}

/** Finishes what a run that was cut off left live. Returns what is wrong with it, if anything is. */
async function checkUnfinished(job: Job, live: LiveVersion, isFirst: boolean): Promise<string[]> {
  const { world, settings, say, cloudflare, worker } = job;
  say(`${short(live.commit)} is live, but nothing says that it passed its checks.`);
  const { hostname } = new URL(settings.PUBLIC_ORIGIN);
  // If Cloudflare does not say, the site itself shows it.
  const owner = await cloudflare.workerAt(hostname).catch(() => worker);
  if (owner !== worker) return ['It never got its address'];
  const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, []);
  const problems = await waitForSite(look, world, isFirst ? limits.newSite : limits.site);
  if (problems.length === 0) {
    say('It passes them now.');
    await record(job, live);
  }
  return problems;
}

type Serving = {
  live: LiveVersion | undefined;
  rolledBack: string | undefined;
  /** What to go back to, which is only ever something that has passed its checks. */
  fallback: LiveVersion | undefined;
  /** What is known to be wrong with what is live. */
  problems: readonly string[];
};

async function moveOn(job: Job, { live, rolledBack, fallback, problems: known }: Serving) {
  const { world, settings, say, quote, storage, commit, migrations } = job;
  const { action, reason, applied, pending, hostnameIsOurs } = await whatToDo(
    job,
    live,
    rolledBack,
  );
  say(`Live: ${live ? short(live.commit) : 'nothing yet'}. This commit: ${short(commit)}.`);
  say(reason);

  if (action === 'skip') return { ok: known.length === 0 };
  if (action === 'stop') return { ok: false };
  if (action === 'hold' && rolledBack) {
    // Opened again if it is missing, as after a rollback by hand.
    const problems = ['Somebody or something rolled it back, so it was not put live again'];
    const serving = live && short(live.commit);
    const state =
      known.length === 0
        ? `${serving} is live.`
        : `**${serving} is live, and fails its checks too:**\n\n${listed(known)}`;
    return { ok: false, issue: failureIssue({ commit: rolledBack, problems, state }) };
  }
  if (action === 'check') {
    if (known.length > 0) return { ok: false };
    const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, []);
    const problems = await waitForSite(look, world, limits.site);
    for (const problem of problems) say(`Failed: ${problem}.`);
    if (problems.length === 0) say('Every check passes.');
    return { ok: problems.length === 0 };
  }

  const { folder } = world.repository;
  const environment = world.plainEnvironment;
  const inFolder = { cwd: folder, env: environment, minutes: limits.build };
  const build = await world.run('pnpm', ['build'], inFolder);
  if (!build.ok) throw new Stopped(`The app could not be built.\n${quote(build.output)}`);
  if (pending.length > 0) {
    say(`Migrations to apply: ${pending.join(', ')}.`);
    if (fallback && fallback.commit !== commit) {
      await checkLiveCode({
        repository: folder,
        live: fallback.commit,
        migrations,
        run: world.run,
        environment,
        quote,
      });
      say('The live version works on the new schema.');
    }
    const backup = await backUp(job, applied, pending);
    await migrateProduction(job, pending, backup);
  } else {
    requireTime(job);
  }

  const outcome = await goLive(job, live, fallback, !hostnameIsOurs);
  if (outcome.ok && pending.length > 0) {
    await removeOldBackups(storage).catch(() =>
      say('Old backups could not be removed. The next deployment with a migration tries again.'),
    );
  }
  return outcome;
}

async function work(job: Job): Promise<Outcome> {
  const { live, rolledBack } = await readLiveVersion(job.cloudflare, job.worker);
  const passed = await readPassed(job.storage);
  if (!live || isSameCode(live, passed)) {
    // Going back to the recorded version would also bring back the secrets that it had. This must
    // not fail in silence, and nothing has changed yet, so an error stops the run.
    if (live && live.versionId !== passed?.versionId) await recordPassed(job.storage, live);
    return moveOn(job, { live, rolledBack, fallback: live, problems: [] });
  }

  const problems = await checkUnfinished(job, live, !passed);
  if (problems.length === 0) {
    return moveOn(job, { live, rolledBack, fallback: live, problems });
  }
  // Somebody may have left a newer version on purpose, which must not come back by itself.
  const earlier = passed && passed.number < live.number ? passed : undefined;
  const given = await giveUp(job, live.commit, problems, earlier);
  if (earlier) return given;
  // With nothing to go back to, only going on can help.
  const outcome = await moveOn(job, {
    live,
    rolledBack,
    fallback: undefined,
    problems,
  }).catch((error: unknown): Outcome => {
    job.say(reasonFor(error));
    return { ok: false };
  });
  return outcome.ok || outcome.issue ? outcome : given;
}

const reasonFor = (error: unknown) =>
  `Stopped. ${error instanceof Error ? error.message : 'Something threw no error.'}`;

/** Puts the checked-out commit live, or says why not. Everything that is printed is public. */
export async function deploy(world: World): Promise<Outcome> {
  const { environment, repository, print } = world;
  const redact = createRedactor([...privateValues(environment), environment['GITHUB_TOKEN'] ?? '']);
  const say = (line: string) => print(redact(line));
  // Cut only once it is redacted, or the end of a value would be left over.
  const quote = (output: string) => redact(output).slice(-3_000);
  const startedAt = world.now().getTime();
  try {
    // Whatever else somebody wrote there, they did not mean that work goes on.
    if (!['', 'false'].includes(environment['AGENT_PAUSED']?.trim() ?? '')) {
      throw new Stopped('AGENT_PAUSED is set. Run this again once the owner has resumed work.');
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
    const cloudflare = createCloudflare(account, world);
    return await work({
      world,
      settings,
      say,
      quote,
      startedAt,
      worker: productionConfig(folder, settings, '').name,
      commit: repository.head(),
      cloudflare,
      storage: cloudflare.storage(settings.BACKUPS_KV_ID),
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
    say(reasonFor(error));
    return { ok: false };
  }
}
