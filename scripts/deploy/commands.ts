import { spawn } from 'node:child_process';

export type CommandResult = { ok: boolean; output: string };
/** Runs a program with exactly this environment, and keeps what it says instead of printing it. */
export type Run = (
  command: string,
  args: readonly string[],
  options: { cwd: string; env: Record<string, string>; minutes: number },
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

export const run: Run = (command, args, { cwd, env, minutes }) =>
  new Promise((resolve) => {
    // In a group of its own, so that what it has started can be stopped with it.
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    const finish = (ok: boolean, more = '') => {
      clearTimeout(timer);
      resolve({ ok, output: Buffer.concat(chunks).toString('utf8') + more });
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // It has just ended by itself.
      }
      finish(false, '\nIt took too long.');
    }, minutes * 60_000);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('error', ({ message }) => finish(false, message));
    child.on('close', (code) => finish(code === 0));
  });
