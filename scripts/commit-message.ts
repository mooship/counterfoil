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

/** Returns what is wrong with a commit message, or null when it is acceptable. */
export function commitMessageProblem(message: string): string | null {
  const subject = message.split('\n', 1)[0] ?? '';
  if (writtenByGit.test(subject)) return null;
  if (!conventional.test(subject)) {
    return `Start the message with a type, such as "feat: log a viewing". Types: ${types.join(', ')}.`;
  }
  if (subject.length > 100) return 'Keep the first line to 100 characters or fewer.';
  return null;
}
