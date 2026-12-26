import { afterAll, beforeAll, expect, onTestFinished, test, vi } from 'vitest';
import { checkHealth } from '#application/check-health.ts';
import { systemClock } from '#infrastructure/catalogue/system-clock.ts';
import { createD1DatabaseProbe } from '#infrastructure/d1/database-probe.ts';
import { openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

test('asks the database for a constant, and reads and writes no table', async () => {
  const { d1, ran } = watch(local.d1);

  await createD1DatabaseProbe(d1).ping();

  expect(ran).toEqual([{ sql: 'SELECT 1', values: [] }]);
});

test('fails when the database does', async () => {
  const watched = watch(local.d1);
  watched.failWith(new Error('D1_ERROR'));

  await expect(createD1DatabaseProbe(watched.d1).ping()).rejects.toThrow('D1_ERROR');
});

test.for([
  ['answers', 0, async () => {}],
  ['fails', 0, () => Promise.reject(new Error('down'))],
  ['says nothing', 1500, () => new Promise<void>(() => {})],
] as const)('no timer is left running after a database that %s', async ([, takes, ping]) => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());

  const healthy = checkHealth({ database: { ping }, timer: systemClock });
  // Not for the others: a timer that was forgotten would run out meanwhile, and not be seen.
  if (takes > 0) await vi.advanceTimersByTimeAsync(takes);
  await healthy;

  expect(vi.getTimerCount()).toBe(0);
});
