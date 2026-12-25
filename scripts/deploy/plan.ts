import type { LiveVersion } from './live-version.ts';

/** What cannot change the running app. Anything not listed here is deployed. */
const withoutEffect = [
  /\.md$/,
  /^(docs|scripts|\.github|\.claude)\//,
  /\.test\.tsx?$/,
  /^src\/client\/test-setup\.ts$/,
  /^(LICENSE|biome\.json|knip\.json|lefthook\.yml|coverage-policy\.ts|vitest\.config\.ts)$/,
  /^(\.gitignore|\.dev\.vars\.example|drizzle\.config\.ts|migrations\/meta\/.*)$/,
  /^(release-please-config\.json|\.release-please-manifest\.json)$/,
];

export const canAffectApp = (path: string) => !withoutEffect.some((pattern) => pattern.test(path));

type Situation = {
  settings: string;
  live: LiveVersion | undefined;
  /** How this commit stands to the live one. */
  relation: 'same' | 'newer' | 'older' | 'unrelated';
  changedFiles: readonly string[];
  /** Migrations of this commit that production has not applied. */
  pending: readonly string[];
  hostnameIsOurs: boolean;
  /** Nothing says that `cf` got to the end when it put the live commit there. */
  isUnfinished: boolean;
  /** Whether this commit holds one that was rolled back, and what became of the issue about it. */
  rolledBack: 'no' | 'noticed' | 'unnoticed';
};

type Decision = { action: 'deploy' | 'check' | 'skip' | 'hold' | 'stop'; reason: string };

/** Compares with what is live, never with the commit before, so that nothing missed stays missed. */
export function decide(situation: Situation): Decision {
  const { live, relation, pending } = situation;
  if (!live) return { action: 'deploy', reason: 'This is the first deployment.' };
  if (relation === 'older') {
    return { action: 'skip', reason: 'A newer commit is live already, so there is nothing to do.' };
  }
  if (relation === 'unrelated') {
    return { action: 'stop', reason: 'The live commit is not part of the history of this one.' };
  }

  // The code goes live before the schedule and the hostname are set, and the site shows neither.
  if (situation.isUnfinished && situation.rolledBack !== 'unnoticed') {
    return {
      action: 'deploy',
      reason: 'The last deployment was not finished, so it is done again.',
    };
  }

  const isUpToDate =
    pending.length === 0 &&
    live.settings === situation.settings &&
    situation.hostnameIsOurs &&
    !situation.isUnfinished;
  if (relation === 'same') {
    return isUpToDate
      ? { action: 'check', reason: 'This commit is live already, so it is only checked.' }
      : { action: 'deploy', reason: 'This commit is live, but its settings or database are not.' };
  }
  if (isUpToDate && !situation.changedFiles.some(canAffectApp)) {
    return { action: 'skip', reason: 'Nothing since the live commit can affect the running app.' };
  }
  if (situation.rolledBack === 'unnoticed') {
    return {
      action: 'hold',
      reason:
        'This commit holds one that was rolled back. Close its issue once that is dealt with, then run this again.',
    };
  }
  return { action: 'deploy', reason: 'There are changes that are not live yet.' };
}
