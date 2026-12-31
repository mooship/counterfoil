import { createInterface } from 'node:readline/promises';
import { network } from './deploy/cloudflare.ts';
import { plainEnvironment, run } from './deploy/commands.ts';
import { restore } from './deploy/restore.ts';

const print = (line: string) => process.stdout.write(`${line}\n`);

async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  // If the input ends at the question, it would otherwise wait for good.
  const ended = new AbortController();
  terminal.once('close', () => ended.abort());
  try {
    return await terminal.question(question, { signal: ended.signal });
  } catch {
    return '';
  } finally {
    terminal.close();
  }
}

try {
  await restore({
    ...network,
    environment: process.env,
    plainEnvironment: plainEnvironment(process.env),
    name: process.argv[2],
    repository: process.cwd(),
    run,
    ask: process.stdin.isTTY && process.stdout.isTTY ? ask : undefined,
    print,
  });
} catch (error) {
  print(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
