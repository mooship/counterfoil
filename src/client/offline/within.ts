/** One request may take this long. After that it is taken to be lost, and sent again later. */
export const REQUEST_PATIENCE = 30_000;

/** Aborts after so long, for what may otherwise never come to an end. */
export function within(patience: number): AbortSignal {
  const waiting = new AbortController();
  setTimeout(() => waiting.abort(), patience);
  return waiting.signal;
}
