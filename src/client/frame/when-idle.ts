/** Does this once the browser has drawn what it has, and soon even if it stays busy. Returns how to call it off. */
export function whenIdle(run: () => void): () => void {
  // Not in every Safari.
  if (!('requestIdleCallback' in globalThis)) {
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  // A page that always has a task waiting, or a frame overrunning, is never idle. Without a limit
  // the worker would then never be registered, nor a version offered that may repair the page.
  const request = requestIdleCallback(run, { timeout: 2000 });
  return () => cancelIdleCallback(request);
}
