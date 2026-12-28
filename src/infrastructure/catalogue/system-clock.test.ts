import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { checkHealth } from '#application/check-health.ts';
import { systemClock } from './system-clock.ts';

beforeEach(() => {
  vi.useFakeTimers({ now: 1000 });
});

afterEach(() => {
  vi.useRealTimers();
});

test('tells the time', () => {
  expect(systemClock.now()).toBe(1000);
});

test('sleeps for as long as asked', async () => {
  let isAwake = false;
  const sleep = systemClock.sleep(500, new AbortController().signal).then(() => {
    isAwake = true;
  });

  await vi.advanceTimersByTimeAsync(499);
  expect(isAwake).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await sleep;
  expect(isAwake).toBe(true);
});

test('stops sleeping when the caller gives up', async () => {
  const controller = new AbortController();
  const reason = new Error('No longer wanted');
  const sleep = systemClock.sleep(500, controller.signal);

  controller.abort(reason);

  await expect(sleep).rejects.toBe(reason);
  await expect(systemClock.sleep(500, controller.signal)).rejects.toBe(reason);
  expect(vi.getTimerCount()).toBe(0);
});

test('gives a signal that has not yet aborted', () => {
  expect(systemClock.timeout(500).aborted).toBe(false);
});

// Not beside a local database: the timers of its connection would be counted too (#96).
test.for([
  ['answers', 0, async () => {}],
  ['fails', 0, () => Promise.reject(new Error('down'))],
  ['says nothing', 1500, () => new Promise<void>(() => {})],
] as const)('no timer is left running after a database that %s', async ([, takes, ping]) => {
  const healthy = checkHealth({ database: { ping }, timer: systemClock });
  // Not for the others: a timer that was forgotten would run out meanwhile, and not be seen.
  if (takes > 0) await vi.advanceTimersByTimeAsync(takes);
  await healthy;

  expect(vi.getTimerCount()).toBe(0);
});
