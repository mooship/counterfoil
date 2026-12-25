/** Does this once the browser has drawn what it has. Returns how to call it off. */
export function whenIdle(run: () => void): () => void {
  // Not in every Safari.
  if (!('requestIdleCallback' in globalThis)) {
    const timer = setTimeout(run);
    return () => clearTimeout(timer);
  }
  const request = requestIdleCallback(run);
  return () => cancelIdleCallback(request);
}
