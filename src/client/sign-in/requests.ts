import { m } from '../paraglide/messages.js';
import { fetchAhead } from '../server/ahead.ts';
import { messageFor } from '../server/refusals.ts';
import { fetchWithSession } from '../server/session.ts';

/** What the owner is told when something fails. The code is the server's, if it was the server that refused. */
export type Failure = { message: string; code?: string };

export class RequestFailed extends Error {
  readonly failure: Failure;
  /** The server was not reached or failed itself, so that the same request may do better later. */
  readonly mayPass: boolean;

  constructor(failure: Failure, mayPass = false) {
    super(failure.message);
    this.failure = failure;
    this.mayPass = mayPass;
  }
}

export async function send(
  method: string,
  path: string,
  body?: object,
  /** Gives the request up, which only helps for one that changes nothing. */
  signal?: AbortSignal,
): Promise<Response> {
  const response = await fetchWithSession(path, {
    method,
    ...(signal && { signal }),
    ...(body && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    throw new RequestFailed({ message: m.failure_unreachable() }, true);
  });
  if (response.ok) return response;
  // Something in front of the server may answer for it, with a page of its own.
  const answer = (await response.json().catch(() => null)) as { error?: Failure } | null;
  const refused = answer?.error;
  throw new RequestFailed(
    refused ? { ...refused, message: messageFor(refused) } : { message: m.failure_bad_answer() },
    response.status >= 500,
  );
}

/** Asked before the browser leaves to turn an app down, because offline it would end on a page of its own. */
export async function checkConnection(): Promise<void> {
  // Any answer will do. A slow database makes this address answer 503, with the server in reach.
  await fetchWithSession('/health').catch(() => {
    throw new RequestFailed({ message: m.failure_not_connected() });
  });
}

export async function signOut(): Promise<void> {
  try {
    await send('POST', '/api/sign-out');
  } catch (error) {
    // The session ended by itself or was revoked, which is what was asked for.
    if (!(error instanceof RequestFailed && error.failure.code === 'not_signed_in')) throw error;
  }
}

/** Longer than a slow network takes, and short enough to be waited out. */
const CHECK_LIMIT_MS = 10_000;

/** What the server says of a session, of which an older one says nothing. */
export type SessionAnswer = {
  sessionId?: string;
  library?: string;
  expiresAt?: string;
  now?: string;
};

/**
 * Null where nobody is signed in. Throws where the server does not say, because that is not the
 * same as that. The details come after the answer, so that nothing waits for them.
 */
export async function isSignedIn(): Promise<{ details: Promise<SessionAnswer> } | null> {
  // Given up after a while, so that a check that hangs leads to the offer to try again.
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), CHECK_LIMIT_MS);
  const response = await fetchAhead('/api/auth/session', { signal: limit.signal }).finally(() =>
    clearTimeout(timer),
  );
  // Without a body it still says that someone is.
  if (response.status === 200) return { details: response.json().catch(() => ({})) };
  if (response.status === 204) return null;
  throw new RequestFailed({ message: m.failure_bad_answer() });
}

export function explain(error: unknown): Failure {
  if (error instanceof RequestFailed) return error.failure;
  // What a passkey's refusal carries. Its class is not imported, which would bring the whole
  // of the passkey library to every screen that can fail.
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code.startsWith('ERROR_')) {
    return {
      message:
        code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'
          ? m.failure_already_registered()
          : m.failure_no_passkey_used(),
    };
  }
  return { message: m.failure_unknown() };
}
