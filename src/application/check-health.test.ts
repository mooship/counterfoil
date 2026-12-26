import { expect, test } from 'vitest';
import { checkHealth } from './check-health.ts';
import type { DatabaseProbe, Timer } from './ports/health.ts';

/** Time passes only when told to, and every wait is noted. */
function heldTimer() {
  const waits: { milliseconds: number; signal: AbortSignal; pass: () => void }[] = [];
  const timer: Timer = {
    sleep: (milliseconds, signal) =>
      new Promise((resolve) => waits.push({ milliseconds, signal, pass: () => resolve() })),
  };
  return { timer, waits };
}

test.for([
  ['answers', async () => {}, true],
  ['fails', () => Promise.reject(new Error('down')), false],
] as const)('a database that %s, with the wait given up', async ([, ping, healthy]) => {
  const { timer, waits } = heldTimer();

  expect(await checkHealth({ database: { ping }, timer })).toBe(healthy);

  expect(waits.map(({ signal }) => signal.aborted)).toEqual([true]);
});

test('a database that has not answered in a second and a half is not healthy', async () => {
  const { timer, waits } = heldTimer();
  const database: DatabaseProbe = { ping: () => new Promise(() => {}) };

  const healthy = checkHealth({ database, timer });
  expect(waits.map(({ milliseconds }) => milliseconds)).toEqual([1500]);
  waits[0]?.pass();

  expect(await healthy).toBe(false);
});
