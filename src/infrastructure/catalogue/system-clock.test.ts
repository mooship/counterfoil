import { afterEach, beforeEach, expect, test, vi } from 'vitest';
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
