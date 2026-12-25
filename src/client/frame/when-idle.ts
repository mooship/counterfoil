/** Does this once the browser has drawn what it has, and soon even if it stays busy. Returns how to call it off. */
export function whenIdle(run: () => void): () => void {
  // Not in every Safari.
  if (!('requestIdleCallback' in globalThis)) {
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  // A page that always has a task waiting, or a frame overrunning, is never idle. Without a limit
  // the worker would then never be registered, nor a version offered that may repair the page.
  // Called off by a flag: a faked clock, as tests have, cannot cancel a callback that has a limit.
  let isOff = false;
  requestIdleCallback(() => isOff || run(), { timeout: 2000 });
  return () => {
    isOff = true;
  };
}
