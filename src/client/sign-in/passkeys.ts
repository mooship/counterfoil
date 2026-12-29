import {
  browserSupportsWebAuthn,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import type { Access } from '#domain/access.ts';
import { m } from '../paraglide/messages.js';
import { RequestFailed, send } from './requests.ts';

// Apart from the other requests, so that showing the library does not fetch what passkeys need.

export async function askFor<Options>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<Options> {
  if (!browserSupportsWebAuthn()) {
    throw new RequestFailed({ message: m.failure_no_passkey_support() });
  }
  const response = await send('POST', path, body, signal);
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

/** A passkey's answer for this one app and this much access. Nothing is granted by it alone. */
export async function proveForApp(query: string, access: Access): Promise<object> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/connected-apps/connection-options',
    { query, access },
  );
  return startAuthentication({ optionsJSON });
}
