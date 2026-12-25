import { afterEach, expect, test, vi } from 'vitest';
import { whenIdle } from './when-idle.ts';

afterEach(() => vi.useRealTimers());

// A faked clock takes an idle callback that has a limit for a timeout, and refuses to cancel it.
test('is called off under a faked clock too', async () => {
  vi.useFakeTimers({ toFake: ['requestIdleCallback', 'cancelIdleCallback'] });
  const run = vi.fn();

  whenIdle(run)();
  await vi.advanceTimersByTimeAsync(5_000);

  expect(run).not.toHaveBeenCalled();
});
