import { titleProblem } from './commit-message.ts';

const { TITLE = '' } = process.env;
const problem = titleProblem(TITLE);
if (problem) {
  process.stderr.write(`${problem}\n`);
  process.exitCode = 1;
}
