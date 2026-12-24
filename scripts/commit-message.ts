const types = [
  'build',
  'chore',
  'ci',
  'docs',
  'feat',
  'fix',
  'perf',
  'refactor',
  'revert',
  'style',
  'test',
];

const conventional = new RegExp(`^(${types.join('|')})(\\([a-z0-9-]+\\))?!?: \\S.*$`);
const writtenByGit = /^(Merge|Revert|fixup!|squash!) /;

/** Returns what is wrong with a commit message, or null. Messages that Git writes itself are accepted. */
export function commitMessageProblem(message: string): string | null {
  const subject = message.split('\n', 1)[0] ?? '';
  return writtenByGit.test(subject) ? null : titleProblem(subject);
}

/** Returns what is wrong with a pull request title, or null. It becomes a commit on main, so there are no exceptions. */
export function titleProblem(subject: string): string | null {
  if (!conventional.test(subject)) {
    return `Start the message with a type, such as "feat: log a viewing". Types: ${types.join(', ')}.`;
  }
  if (subject.length > 100) return 'Keep the first line to 100 characters or fewer.';
  return null;
}
