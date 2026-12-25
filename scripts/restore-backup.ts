import { network } from './deploy/cloudflare.ts';
import { plainEnvironment, run } from './deploy/commands.ts';
import { restore } from './deploy/restore.ts';

const print = (line: string) => process.stdout.write(`${line}\n`);

try {
  await restore({
    ...network,
    environment: process.env,
    plainEnvironment: plainEnvironment(process.env),
    name: process.argv[2],
    repository: process.cwd(),
    run,
    print,
  });
} catch (error) {
  print(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
