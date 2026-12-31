import { PassThrough } from 'node:stream';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';

type Ask = ((question: string) => Promise<string>) | undefined;

afterEach(() => {
  vi.doUnmock('./deploy/restore.ts');
  vi.doUnmock('node:readline/promises');
});

/** Runs the script itself, with a restore that only shows what it was given to ask with. */
async function runTheScript(
  isTerminal: { stdin: boolean; stdout: boolean },
  use: (ask: Ask) => Promise<void>,
) {
  vi.resetModules();
  vi.doMock('./deploy/restore.ts', () => ({
    restore: ({ ask }: { ask: Ask }) => use(ask),
  }));
  const before = [process.stdin.isTTY, process.stdout.isTTY] as const;
  process.stdin.isTTY = isTerminal.stdin;
  process.stdout.isTTY = isTerminal.stdout;
  try {
    await import('./restore-backup.ts');
  } finally {
    [process.stdin.isTTY, process.stdout.isTTY] = before;
  }
}

test.for([
  { stdin: false, stdout: true },
  { stdin: true, stdout: false },
  { stdin: false, stdout: false },
])('without a terminal there is nobody to ask: %o', async (isTerminal) => {
  const given: Ask[] = [];

  await runTheScript(isTerminal, async (ask) => {
    given.push(ask);
  });

  expect(given).toEqual([undefined]);
});

test.for([
  ['typed', async (): Promise<string> => 'counterfoil-practice', 'counterfoil-practice'],
  // As when the input ends at the question.
  ['not given', () => Promise.reject(new Error('closed')), ''],
] as const)('in a terminal, an answer that is %s is passed on', async ([, question, expected]) => {
  const close = vi.fn();
  vi.doMock('node:readline/promises', () => ({
    createInterface: () => ({ question, close, once: () => {} }),
  }));
  const answers: (string | undefined)[] = [];

  await runTheScript({ stdin: true, stdout: true }, async (ask) => {
    answers.push(await ask?.('Type it: '));
  });

  expect(answers).toEqual([expected]);
  expect(close).toHaveBeenCalled();
});

test('input that ends at the question answers it with nothing', async () => {
  // The real question, asked of a stream that stands in for the keyboard.
  const keyboard = Object.assign(new PassThrough(), { isTTY: true });
  const screen = Object.assign(new PassThrough(), { isTTY: true });
  const stdin = vi.spyOn(process, 'stdin', 'get').mockReturnValue(keyboard as never);
  const stdout = vi.spyOn(process, 'stdout', 'get').mockReturnValue(screen as never);
  onTestFinished(() => {
    stdin.mockRestore();
    stdout.mockRestore();
  });
  const answers: (string | undefined)[] = [];
  vi.resetModules();
  vi.doMock('./deploy/restore.ts', () => ({
    restore: async ({ ask }: { ask: Ask }) => {
      const answer = ask?.('Type it: ');
      keyboard.end();
      answers.push(await answer);
    },
  }));

  await import('./restore-backup.ts');

  expect(answers).toEqual(['']);
});
