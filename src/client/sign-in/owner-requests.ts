import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';
import { m } from '../paraglide/messages.js';
import { askFor } from './passkeys.ts';
import { RequestFailed, send } from './requests.ts';

// What only a signed-in owner asks for, apart from what the first page needs.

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
  let answer: RegistrationResponseJSON;
  try {
    answer = await startRegistration({ optionsJSON });
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED')
      throw error;
    // Elsewhere it is told to sign in with that one, which the owner here has done.
    throw new RequestFailed({ message: m.passkey_already_here() });
  }
  await send('POST', '/api/passkeys', { name, answer });
}

/** Takes a passkey, used now, and not only a session. */
export async function removePasskey(id: string, onProved: () => void): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/passkeys/deletion-options',
    { id },
  );
  const proof = await startAuthentication({ optionsJSON });
  onProved();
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

/** Removes the library and all that hangs on it. `onProved` is told when it is on its way. */
export async function deleteEverything(signal: AbortSignal, onProved: () => void): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialRequestOptionsJSON>(
    '/api/delete-everything/options',
    undefined,
    signal,
  );
  signal.throwIfAborted();
  const takeAway = () => WebAuthnAbortService.cancelCeremony();
  signal.addEventListener('abort', takeAway);
  const proof = await startAuthentication({ optionsJSON }).finally(() =>
    signal.removeEventListener('abort', takeAway),
  );
  // Not every device stops when it is told to.
  signal.throwIfAborted();
  onProved();
  await send('POST', '/api/delete-everything', { proof });
}
