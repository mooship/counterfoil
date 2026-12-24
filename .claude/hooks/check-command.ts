import { readFileSync } from 'node:fs';
import { commandProblem } from './command-rules.ts';

const { tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
const problem = commandProblem(input.command);
if (problem) {
  process.stderr.write(`${problem}\n`);
  // Claude Code treats exit code 2 as "do not run this, and tell the agent why".
  process.exitCode = 2;
}
