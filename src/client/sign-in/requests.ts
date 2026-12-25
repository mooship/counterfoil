import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';
import type { Access } from '#domain/access.ts';
import { m } from '../paraglide/messages.js';
import { messageFor } from '../server/refusals.ts';
import { fetchWithSession } from '../server/session.ts';

/** What the owner is told when something fails. The code is the server's, if it was the server that refused. */
export type Failure = { message: string; code?: string };

export class RequestFailed extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(failure.message);
    this.failure = failure;
  }
}

async function send(method: string, path: string, body?: object): Promise<Response> {
  const response = await fetchWithSession(path, {
    method,
    ...(body && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    throw new RequestFailed({ message: m.failure_unreachable() });
  });
  if (response.ok) return response;
  // Something in front of the server may answer for it, with a page of its own.
  const answer = (await response.json().catch(() => null)) as { error?: Failure } | null;
  const refused = answer?.error;
  throw new RequestFailed(
    refused ? { ...refused, message: messageFor(refused) } : { message: m.failure_bad_answer() },
  );
}

async function askFor<Options>(path: string, body?: object): Promise<Options> {
  if (!browserSupportsWebAuthn()) {
    throw new RequestFailed({ message: m.failure_no_passkey_support() });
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
    throw new RequestFailed({ message: m.failure_not_connected() });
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

/** The first of two steps, as the device asks twice: that it is the owner who adds a passkey. */
export async function confirmAddition(): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/passkeys/addition-options',
  );
  const proof = await startAuthentication({ optionsJSON });
  return askFor('/api/passkeys/options', { proof });
}

/** The second: the new passkey itself, made with what the first step gave. */
export async function addPasskey(
  name: string,
  optionsJSON: PublicKeyCredentialCreationOptionsJSON,
): Promise<void> {
  const answer = await startRegistration({ optionsJSON });
  await send('POST', '/api/passkeys', { name, answer });
}

/** Takes a passkey, used now, and not only a session. */
export async function removePasskey(id: string): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/passkeys/deletion-options',
    { id },
  );
  const proof = await startAuthentication({ optionsJSON });
  await send('DELETE', `/api/passkeys/${id}`, { proof });
}

/** What is not there any more is as good as ended, which is what was asked for. */
async function end(path: string): Promise<void> {
  try {
    await send('DELETE', path);
  } catch (error) {
    if (!(error instanceof RequestFailed && error.failure.code === 'not_found')) throw error;
  }
}

export const endSession = (id: string) => end(`/api/sessions/${id}`);

export const disconnectApp = (id: string) => end(`/api/connected-apps/${id}`);

export async function signOut(): Promise<void> {
  try {
    await send('POST', '/api/sign-out');
  } catch (error) {
    // The session ended by itself or was revoked, which is what was asked for.
    if (!(error instanceof RequestFailed && error.failure.code === 'not_signed_in')) throw error;
  }
}

/** Throws where the server does not say, because that is not the same as nobody being signed in. */
export async function isSignedIn(): Promise<boolean> {
  const response = await fetch('/api/sessions');
  if (response.ok) return true;
  if (response.status === 401) return false;
  throw new RequestFailed({ message: m.failure_bad_answer() });
}

export function explain(error: unknown): Failure {
  if (error instanceof RequestFailed) return error.failure;
  if (error instanceof WebAuthnError) {
    return {
      message:
        error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'
          ? m.failure_already_registered()
          : m.failure_no_passkey_used(),
    };
  }
  return { message: m.failure_unknown() };
}
