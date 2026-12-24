import type { Clock } from './fetch-json.ts';

/** For tests. Sleeping moves time on at once, and timeouts pass only when told to. */
export function createFakeClock(start = 0) {
  let time = start;
  const slept: number[] = [];
  const timeouts: { after: number; controller: AbortController }[] = [];

  const clock: Clock = {
    now: () => time,
    async sleep(milliseconds, signal) {
      signal.throwIfAborted();
      slept.push(milliseconds);
      time += milliseconds;
    },
    timeout(milliseconds) {
      const controller = new AbortController();
      timeouts.push({ after: milliseconds, controller });
      return controller.signal;
    },
  };

  return {
    clock,
    slept,
    timeouts,
    pass(milliseconds: number) {
      time += milliseconds;
    },
    /** Lets the newest timeout run out. */
    expire() {
      timeouts.at(-1)?.controller.abort();
    },
  };
}
