import { spawn } from 'node:child_process';

export type CommandResult = { ok: boolean; output: string };
/** Runs a program with exactly this environment, and keeps what it says instead of printing it. */
export type Run = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string> },
) => Promise<CommandResult>;

/** What programs need to find each other. Nothing else is handed on, secrets least of all. */
export function plainEnvironment(environment: NodeJS.ProcessEnv): Record<string, string> {
  const names = ['PATH', 'HOME', 'TMPDIR', 'PNPM_HOME', 'LANG'];
  return {
    CI: 'true',
    ...Object.fromEntries(
      names.flatMap((name) => (environment[name] ? [[name, environment[name]]] : [])),
    ),
  };
}

export const run: Run = (command, args, { cwd, env }) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', ({ message }) => resolve({ ok: false, output: message }));
    child.on('close', (code) =>
      resolve({ ok: code === 0, output: Buffer.concat(chunks).toString('utf8') }),
    );
  });
