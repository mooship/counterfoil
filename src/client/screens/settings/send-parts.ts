import { m } from '../../paraglide/messages.js';
import { RequestFailed, send } from '../../sign-in/requests.ts';

/** How long to wait before each new try. The ticket of an export is good for ten minutes. */
const WAITS_MS = [1_000, 2_000, 4_000];

/**
 * One request of many, as a large library takes, on a phone that may lose its connection for a
 * moment. One that fails is sent again. Not what the server refuses, as it would do so again.
 */
export async function sendPart<Answer>(
  { path, body, signal }: { path: string; body: object; signal: AbortSignal },
  read: (response: Response) => Answer | Promise<Answer>,
  onRetry: () => void,
): Promise<Answer> {
  for (let tries = 0; ; tries += 1) {
    signal.throwIfAborted();
    try {
      return await read(await send('POST', path, body));
    } catch (error) {
      const wait = WAITS_MS[tries];
      // A connection that drops in the middle of a file may well be back after the wait.
      const isPassing =
        error instanceof RequestFailed && (error.mayPass || error.failure.code === 'offline');
      if (!isPassing || wait === undefined) throw error;
      onRetry();
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

/** The body, read whole. The connection can be lost after the answer has begun. */
export async function wholeBody<Body>(body: Promise<Body>): Promise<Body> {
  return body.catch(() => {
    throw new RequestFailed({ message: m.failure_unreachable() }, true);
  });
}
