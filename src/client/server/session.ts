import { fetchAhead, unlessGivenUp } from './ahead.ts';

const listeners = new Set<() => void>();

/** Calls `listener` whenever the server says that there is no session. Returns how to stop. */
export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Settles once the check that is under way has said yes, and never otherwise. */
let held: Promise<void> | null = null;

/**
 * Holds what `fetchWithSession` answers until this check of the session has said yes. The library
 * may then be asked for beside the check, and no answer is used by someone who turns out not to
 * be signed in. After a no, or no answer, what was held is never given: it is dropped, and not
 * refused, as a screen that is about to go would show a refusal as an error. The check must not
 * itself use `fetchWithSession`.
 */
export function holdingAnswers(check: Promise<boolean>): Promise<boolean> {
  const verdict = new Promise<void>((resolve) => {
    const settled = (isYes: boolean) => {
      // A check that was given up, or has been followed by another, releases nothing: a late yes
      // would let an old refusal end a session that has begun since.
      if (held !== verdict) return;
      held = null;
      // A turn later, so that the session is known to be in before an answer is met, and one
      // that says it has since ended is heard.
      if (isYes) setTimeout(resolve);
    };
    check.then(settled, () => settled(false));
  });
  held = verdict;
  return check;
}

/**
 * For a check that is given up, as by signing out: what is asked from now on is not part of it,
 * and signing in must not wait for its answer. What it holds already stays held.
 */
export function stopHolding(): void {
  held = null;
}

/**
 * Gives up what goes too long without an answer, after which it is not known what became of it:
 * a write, or a read that one may wait for. Not the searches and the other reads of what a screen
 * shows, nor what its caller can give up. A part of a file may take a slow line much longer. By
 * the browser's own clock, so that it is not a timer of the page's.
 */
function limited(url: string, init: RequestInit = {}): RequestInit {
  const { method = 'GET', signal } = init;
  if (signal || (method === 'GET' ? !url.includes('/titles/') : url.endsWith('/search')))
    return init;
  return { ...init, signal: AbortSignal.timeout(url.includes('port') ? 120_000 : 20_000) };
}

/** `fetch`, for every request that the session opens the way to. */
export async function fetchWithSession(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const verdict = held;
  const answer = fetchAhead(input, limited(String(input), init));
  if (verdict) {
    // A failure is held too, or it would be shown before the check has answered.
    await answer.catch(() => {});
    await unlessGivenUp(verdict, init?.signal);
  }
  const response = await answer;
  if (response.status === 401) for (const listener of listeners) listener();
  return response;
}
