import { Stopped } from './stopped.ts';

export type Issue = { title: string; body: string };

export const short = (commit: string) => commit.slice(0, 7);
export const listed = (problems: readonly string[]) =>
  problems.map((problem) => `- ${problem}`).join('\n');

const failureTitle = (commit: string) => `Deployment of ${short(commit)} failed`;

const footer = '\n\n---\n\nWritten by the deployment workflow.';

/** Public, so it holds only fixed words, the names of checks and commits. */
export function failureIssue(options: {
  commit: string;
  problems: readonly string[];
  /** What serves now, for someone who reads nothing else. */
  state: string;
}): Issue {
  const { commit, problems, state } = options;
  return {
    title: failureTitle(commit),
    body: `${commit} went live, and the checks afterwards failed:\n\n${listed(problems)}\n\n${state}\n\nWhile this is open, no commit that holds ${short(commit)} replaces an older one that is serving again. A pull request that fixes the problem can close it. [What to do](https://github.com/mooship/counterfoil/blob/main/docs/deploying.md#the-checks-failed-after-going-live)${footer}`,
  };
}

/** Whether someone has closed the issue about this commit. */
export async function isIssueClosed(
  fetch: typeof globalThis.fetch,
  { repository, token }: { repository: string; token: string },
  commit: string,
): Promise<boolean> {
  // Only what the workflow itself opened counts, because anyone can open an issue.
  const search = new URLSearchParams({
    creator: 'github-actions[bot]',
    state: 'all',
    per_page: '100',
  });
  const response = await fetch(`https://api.github.com/repos/${repository}/issues?${search}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Stopped(`GitHub did not list the issues (${response.status}).`);
  const issues = (await response.json()) as { title: string; state: string }[];
  const about = issues.filter(({ title }) => title === failureTitle(commit));
  return about.length > 0 && about.every(({ state }) => state === 'closed');
}
