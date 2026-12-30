/*
 * What public/theme.js asked for before the app was there. Each answer is handed over once, to
 * the first request that is the same, and nothing else is read from it.
 */
declare global {
  interface Window {
    /** By address and body. Nothing where it was not asked for in the end, or did not arrive. */
    ahead?: Record<string, Promise<Response | undefined>>;
  }
}

/** Forgets what was asked for, as nobody who signs in after this may be given it. */
export function forgetAhead(): void {
  delete window.ahead;
}

/** Waits for `answer`, for no longer than the request is wanted. */
export function unlessGivenUp<Value>(
  answer: Promise<Value>,
  signal: AbortSignal | null | undefined,
): Promise<Value> {
  if (!signal) return answer;
  return new Promise<Value>((resolve, reject) => {
    const giveUp = () => reject(signal.reason);
    if (signal.aborted) giveUp();
    else signal.addEventListener('abort', giveUp, { once: true });
    answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', giveUp));
  });
}

/** `fetch`, or the answer to the same request if it was made already. */
export async function fetchAhead(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const key = `${input}${init?.body ?? ''}`;
  const asked = window.ahead?.[key];
  if (!asked) return fetch(input, init);
  delete window.ahead?.[key];
  return (await unlessGivenUp(asked, init?.signal)) ?? fetch(input, init);
}
