import { expect, test } from 'vitest';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import type { LogEntry } from './api.ts';
import { createScheduledHandler } from './scheduled.ts';

/** Runs the handler once with a job that takes 5 ms, and gives back what it logged. */
async function logOf(
  step: (() => Promise<boolean>) | undefined,
  tidy = async () => {},
): Promise<LogEntry[]> {
  const logs: LogEntry[] = [];
  let time = 0;
  const run = createScheduledHandler({
    schedule: step && {
      jobs: createTestLibrary().jobs,
      tidy,
      scheduled: [
        {
          name: 'season_refresh',
          step: () => {
            time += 5;
            return step();
          },
        },
      ],
    },
    log: (entry) => logs.push(entry),
    now: () => time,
    newRequestId: () => 'request-1',
  });
  await run();
  return logs;
}

const entry = { requestId: 'request-1', route: 'scheduled', status: 200, durationMs: 5 };

test('a step is logged as a request is, whether or not it found something to do', async () => {
  expect(await logOf(async () => true)).toEqual([entry]);
  expect(await logOf(async () => false)).toEqual([entry]);
});

test('a step that breaks off is logged with a code and nothing of the error', async () => {
  const logs = await logOf(async () => {
    throw new Error('private words');
  });

  expect(logs).toEqual([{ ...entry, status: 500, errorCode: 'internal' }]);
});

test('tidying that fails is logged, and does not keep a job from its turn', async () => {
  const logs = await logOf(
    async () => true,
    async () => {
      throw new Error('private words');
    },
  );

  expect(logs).toEqual([{ ...entry, status: 500, errorCode: 'internal' }]);
});

test('nothing runs without a valid configuration', async () => {
  expect(await logOf(undefined)).toEqual([
    { ...entry, status: 503, durationMs: 0, errorCode: 'misconfigured' },
  ]);
});
