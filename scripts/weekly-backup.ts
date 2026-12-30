import { appendFileSync } from 'node:fs';
import { network } from './deploy/cloudflare.ts';
import { createRepository } from './deploy/repository.ts';
import { takeEnvironment } from './deploy/settings.ts';
import { backUpWeekly, weeklyOutputs } from './deploy/weekly.ts';

const outcome = await backUpWeekly({
  ...network,
  environment: takeEnvironment(process.env),
  repository: createRepository(process.cwd()),
  now: () => new Date(),
  print: (line) => process.stdout.write(`${line}\n`),
});
const outputs = process.env['GITHUB_OUTPUT'];
if (outputs) appendFileSync(outputs, weeklyOutputs(outcome));
if (!outcome.ok) process.exitCode = 1;
