import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { appendFileSync } from 'node:fs';
import { network } from './deploy/cloudflare.ts';
import { plainEnvironment, run } from './deploy/commands.ts';
import { deploy } from './deploy/deploy.ts';
import { createRepository } from './deploy/repository.ts';
import { settingNames } from './deploy/settings.ts';

/** Only a clear "no such name" means that the name is free. */
const resolves = (hostname: string) =>
  lookup(hostname).then(
    () => true,
    ({ code }) => {
      if (code === 'ENOTFOUND' || code === 'ENODATA') return false;
      throw new Error('The name in PUBLIC_ORIGIN could not be looked up.');
    },
  );

const environment = { ...process.env };
// A program that is started without an environment of its own would get this one.
for (const name of [...settingNames, 'GITHUB_TOKEN']) delete process.env[name];

const { ok, issue } = await deploy({
  ...network,
  environment,
  plainEnvironment: plainEnvironment(process.env),
  repository: createRepository(process.cwd()),
  run,
  now: () => new Date(),
  resolves,
  print: (line) => process.stdout.write(`${line}\n`),
});

// For the job that opens the issue, which holds none of the secrets.
const outputs = process.env['GITHUB_OUTPUT'];
if (issue && outputs) {
  const end = randomUUID();
  appendFileSync(outputs, `title=${issue.title}\nbody<<${end}\n${issue.body}\n${end}\n`);
}
if (!ok) process.exitCode = 1;
