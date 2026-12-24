import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';

import type { Access } from '#domain/access.ts';

/** What the owner is told when something fails. The code is the server's, if it was the server that refused. */
export type Failure = { message: string; code?: string };

class RequestFailed extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(failure.message);
    this.failure = failure;
  }
}

async function send(method: string, path: string, body?: object): Promise<Response> {
  const response = await fetch(path, {
    method,
    ...(body && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    throw new RequestFailed({
      message: 'The server could not be reached. Check your connection, then try again.',
    });
  });
  if (response.ok) return response;
  // Something in front of the server may answer for it, with a page of its own.
  const answer = (await response.json().catch(() => null)) as { error?: Failure } | null;
  throw new RequestFailed(
    answer?.error ?? {
      message: 'The server is not answering as it should. Try again in a few minutes.',
    },
  );
}

async function askFor<Options>(path: string, body?: object): Promise<Options> {
  if (!browserSupportsWebAuthn()) {
    throw new RequestFailed({
      message: 'This browser cannot use passkeys. Update it, or open this page in another browser.',
    });
  }
  const response = await send('POST', path, body);
  return ((await response.json()) as { options: Options }).options;
}

export async function setUp(token: string, name: string): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialCreationOptionsJSON>(
    '/api/auth/setup/options',
    { token, name },
  );
  const answer = await startRegistration({ optionsJSON });
  await send('POST', '/api/auth/setup', { token, name, answer });
}

export async function signIn(): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/auth/sign-in/options',
  );
  const proof = await startAuthentication({ optionsJSON });
  await send('POST', '/api/auth/sign-in', { proof });
}

/** Asked before the browser leaves to turn an app down, because offline it would end on a page of its own. */
export async function checkConnection(): Promise<void> {
  try {
    await send('GET', '/healthz');
  } catch {
    throw new RequestFailed({
      message:
        'Nothing was connected. The server could not be reached, so the app does not know yet. You can close this page.',
    });
  }
}

/** A passkey's answer for this one app and this much access. Nothing is granted by it alone. */
export async function proveForApp(query: string, access: Access): Promise<object> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/connected-apps/connection-options',
    { query, access },
  );
  return startAuthentication({ optionsJSON });
}

export async function signOut(): Promise<void> {
  try {
    await send('POST', '/api/sign-out');
  } catch (error) {
    // The session ended by itself or was revoked, which is what was asked for.
    if (!(error instanceof RequestFailed && error.failure.code === 'not_signed_in')) throw error;
  }
}

/** Offline this is false, and signing in then says what is wrong. */
export async function isSignedIn(): Promise<boolean> {
  try {
    return (await fetch('/api/sessions')).ok;
  } catch {
    return false;
  }
}

export function explain(error: unknown): Failure {
  if (error instanceof RequestFailed) return error.failure;
  if (error instanceof WebAuthnError) {
    return {
      message:
        error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'
          ? 'This device already has a passkey for this site. Sign in with it instead.'
          : 'No passkey was used. Try again when you are ready.',
    };
  }
  return { message: 'Something went wrong. Please try again.' };
}
