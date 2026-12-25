import { scriptsIn, siteProblems, waitForSite } from './check-site.ts';
import { failureIssue, listed, short } from './issue.ts';
import type { Job, Outcome } from './job.ts';
import { limits } from './limits.ts';
import { type LiveVersion, messageFor, readIfLive, servingVersion } from './live-version.ts';
import { builtPage, writeOutput } from './output.ts';
import { recordPassed } from './passed.ts';
import { settingsFingerprint } from './settings.ts';

/** Never throws, because what it returns goes into the issue. */
async function rollBack(job: Job, from: string, to: LiveVersion): Promise<string> {
  const { world, settings, say, quote, cloudflare, cf, worker } = job;
  const { ok, output, withOlderSecrets } = await cf
    .rollBack(worker, to.versionId, `Instead of ${from}`)
    .catch(() => ({ ok: false, output: 'cf could not be started.', withOlderSecrets: false }));
  if (!ok) say(quote(output));
  // What Cloudflare serves counts, whatever `cf` says.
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
  // An upload that `cf` had given up on could have landed since.
  if ((await servingVersion(cloudflare, worker).catch(() => serving)) !== to.versionId) {
    say('Another version has taken its place.');
    return `**${short(to.commit)} is not live**, though it was for a moment. Another version took its place. This needs somebody now.`;
  }
  const token = withOlderSecrets
    ? ' It brought back the setup token that it had. If you have changed that since, change it again.'
    : '';
  const state = `${short(to.commit)} is live again. The database was not changed back.${token}`;
  say(state);
  return problems.length === 0
    ? state
    : `${state}\n\nIt fails too, so the cause may be outside the code:\n\n${listed(problems)}`;
}

/** Goes back if there is something to go back to. Either way it ends in an issue. */
export async function giveUp(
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

/** Until this is written the version counts as unfinished, and the next run deploys again. */
async function record({ storage, say }: Job, version: LiveVersion | undefined): Promise<void> {
  try {
    if (version) await recordPassed(storage, version);
  } catch {
    say('That it passed could not be recorded, so the next run deploys again.');
  }
}

export async function goLive(
  job: Job,
  live: LiveVersion | undefined,
  fallback: LiveVersion | undefined,
  isNewAddress: boolean,
): Promise<Outcome> {
  const { world, settings, say, quote, cloudflare, cf, commit, worker } = job;
  const { folder } = world.repository;
  const origin = { commit, settings: settingsFingerprint(settings) };
  // Later the owner changes it in Cloudflare (docs/recovering-access.md), which must win.
  const secrets = live ? undefined : { SETUP_TOKEN: settings.SETUP_TOKEN };
  const { ok, output } = await cf.deploy(
    (privateFolder) => writeOutput(folder, settings, privateFolder),
    messageFor(origin),
    secrets,
  );
  if (ok && output) say(`cf warned about this:\n${quote(output)}`);
  if (!ok) {
    say(`cf could not finish the deployment.\n${quote(output)}`);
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
    return giveUp(job, commit, ['`cf` could not finish putting it live'], fallback);
  }

  const look = () =>
    siteProblems(
      world.fetch,
      settings.PUBLIC_ORIGIN,
      scriptsIn(builtPage(folder)),
      settings.WEB_ANALYTICS === 'on',
    );
  const problems = await waitForSite(look, world, isNewAddress ? limits.newSite : limits.site);
  if (problems.length > 0) return giveUp(job, commit, problems, fallback);
  say(`${short(commit)} is live, and every check passes.`);
  const version = await readIfLive(cloudflare, worker, origin).catch(() => undefined);
  if (!version) say('Cloudflare did not say so itself, so the next run deploys again.');
  await record(job, version);
  return { ok: true };
}

/** Looks at what a run that was cut off left live. Returns what is wrong with it, if anything is. */
export async function checkUnfinished(
  job: Job,
  live: LiveVersion,
  isFirst: boolean,
): Promise<string[]> {
  const { world, settings, say, cloudflare, worker } = job;
  say(`${short(live.commit)} is live, but nothing says that it passed its checks.`);
  const { hostname } = new URL(settings.PUBLIC_ORIGIN);
  // If Cloudflare does not say, the site itself shows it.
  const owner = await cloudflare.workerAt(hostname).catch(() => worker);
  if (owner !== worker) return ['It never got its address'];
  const look = () => siteProblems(world.fetch, settings.PUBLIC_ORIGIN, []);
  const problems = await waitForSite(look, world, isFirst ? limits.newSite : limits.site);
  if (problems.length === 0) say('It passes them now.');
  return problems;
}
