import { network } from './deploy/cloudflare.ts';
import { createRepository } from './deploy/repository.ts';
import { takeEnvironment } from './deploy/settings.ts';
import { backUpWeekly } from './deploy/weekly.ts';

const { ok } = await backUpWeekly({
  ...network,
  environment: takeEnvironment(process.env),
  repository: createRepository(process.cwd()),
  now: () => new Date(),
  print: (line) => process.stdout.write(`${line}\n`),
});
if (!ok) process.exitCode = 1;
