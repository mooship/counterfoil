import { readFileSync } from 'node:fs';
import { commitMessageProblem } from './commit-message.ts';

const problem = commitMessageProblem(readFileSync(process.argv[2] ?? '', 'utf8'));
if (problem) {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 1;
}
