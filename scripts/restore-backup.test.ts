import { afterEach, expect, test, vi } from 'vitest';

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
