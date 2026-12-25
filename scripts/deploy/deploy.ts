import { join } from 'node:path';
import configuration from '../../cloudflare.config.ts';
import { readMigrations } from '../migrations/history.ts';
import { removeOldBackups } from './backup.ts';
import { createCf } from './cf.ts';
import { siteProblems, waitForSite } from './check-site.ts';
import { createCloudflare } from './cloudflare.ts';
import { appliedMigrations, backUp, migrateProduction, requireKnown } from './database.ts';
import { checkUnfinished, giveUp, goLive } from './going-live.ts';
import { reasonFor, workInPublic } from './in-public.ts';
import { failureIssue, isIssueClosed, listed, short } from './issue.ts';
import { type Job, type Outcome, requireTime, type World } from './job.ts';
import { limits } from './limits.ts';
import { checkLiveCode } from './live-tests.ts';
import { type LiveVersion, readLiveVersion } from './live-version.ts';
import { checkBuild } from './output.ts';
import { isSameCode, readPassed, recordPassed } from './passed.ts';
import { decide } from './plan.ts';
import { readSettings, requireReady, settingsFingerprint } from './settings.ts';
import { Stopped } from './stopped.ts';
import { sayHowOldWeeklyIs } from './weekly.ts';

async function whatToDo(job: Job, { live, rolledBack, isUnfinished = false }: Serving) {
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
  // `cf` takes an address away from another Worker or DNS record without asking.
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
    isUnfinished,
    rolledBack: !holdsRolledBack ? 'no' : isNoticed ? 'noticed' : 'unnoticed',
  });

  // An older commit knows nothing of newer migrations, and has nothing to do anyway.
  if (relation !== 'older') requireKnown(migrations, applied);
  return { ...decision, applied, pending, hostnameIsOurs };
}

type Serving = {
  live: LiveVersion | undefined;
  rolledBack: string | undefined;
  /** What to go back to, which is only ever something that has passed its checks. */
  fallback: LiveVersion | undefined;
  /** What is known to be wrong with what is live. */
  problems: readonly string[];
  /** It works, but whether everything around it was set is not known. */
  isUnfinished?: boolean;
};

async function moveOn(job: Job, serving: Serving) {
  const { live, rolledBack, fallback, problems: known } = serving;
  const { world, settings, say, quote, storage, commit, migrations } = job;
  const { action, reason, applied, pending, hostnameIsOurs } = await whatToDo(job, serving);
  say(`Live: ${live ? short(live.commit) : 'nothing yet'}. This commit: ${short(commit)}.`);
  say(reason);

  if (action === 'skip') return { ok: known.length === 0 };
  if (action === 'stop') return { ok: false };
  if (action === 'hold' && rolledBack) {
    // Opened again if it is missing, as after a rollback by hand.
    const problems = ['Somebody or something rolled it back, so it was not put live again'];
    const name = live && short(live.commit);
    const state =
      known.length === 0
        ? `${name} is live.`
        : `**${name} is live, and fails its checks too:**\n\n${listed(known)}`;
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
  const build = await world.run('pnpm', ['build'], {
    cwd: folder,
    // Not a secret, and the only setting that changes what is built.
    env: { ...environment, WEB_ANALYTICS: settings.WEB_ANALYTICS },
    minutes: limits.build,
  });
  if (!build.ok) throw new Stopped(`The app could not be built.\n${quote(build.output)}`);
  checkBuild(folder, settings);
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
  // Somebody may have left a newer version on purpose, which must not come back by itself.
  const earlier = passed && passed.number < live.number ? passed : undefined;
  if (problems.length === 0) {
    // Doing an older one again would hide that a newer one was rolled back.
    const isUnfinished =
      rolledBack === undefined || job.world.repository.contains(job.commit, rolledBack);
    // Going back from a commit to itself would help nobody.
    const fallback = live.commit === job.commit ? earlier : live;
    return moveOn(job, { live, rolledBack, fallback, problems, isUnfinished });
  }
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

/** Puts the checked-out commit live, or says why not. */
export function deploy(world: World): Promise<Outcome> {
  const { environment, repository } = world;
  const startedAt = world.now().getTime();
  return workInPublic(world, async ({ say, quote }) => {
    const result = readSettings(environment);
    if (result.state === 'absent') {
      say('The production environment is not filled in yet, so there is nowhere to deploy to.');
      return { ok: true };
    }
    const settings = requireReady(result);
    const { folder } = repository;
    const account = {
      accountId: settings.CLOUDFLARE_ACCOUNT_ID,
      token: settings.CLOUDFLARE_API_TOKEN,
    };
    const cloudflare = createCloudflare(account, world);
    const storage = cloudflare.storage(settings.BACKUPS_KV_ID);
    await sayHowOldWeeklyIs(storage, world.now(), say);
    return work({
      world,
      settings,
      say,
      quote,
      startedAt,
      worker: configuration.worker.name,
      commit: repository.head(),
      cloudflare,
      storage,
      cf: createCf({
        repository: folder,
        account,
        run: world.run,
        environment: world.plainEnvironment,
      }),
      migrations: readMigrations(join(folder, 'migrations')),
    });
  });
}
