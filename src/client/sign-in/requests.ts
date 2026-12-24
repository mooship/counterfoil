import {
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';

/** Something the owner can be told, in the words they are told it. */
class Refusal extends Error {}

async function send(method: string, path: string, body?: object): Promise<Response> {
  const response = await fetch(path, {
    method,
    ...(body && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (response.ok) return response;
  const { error } = (await response.json()) as { error: { message: string } };
  throw new Refusal(error.message);
}

async function askFor<Options>(path: string, body?: object): Promise<Options> {
  const { options } = (await (await send('POST', path, body)).json()) as { options: Options };
  return options;
}

export async function setUp(token: string, name: string): Promise<void> {
  const optionsJSON = await askFor<PublicKeyCredentialCreationOptionsJSON>(
    '/api/auth/setup/options',
    { token },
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

export async function signOut(): Promise<void> {
  await send('POST', '/api/sign-out');
}

/** Offline this is false, and signing in then says what is wrong. */
export async function isSignedIn(): Promise<boolean> {
  try {
    return (await fetch('/api/sessions')).ok;
  } catch {
    return false;
  }
}

export function explain(error: unknown): string {
  if (error instanceof Refusal) return error.message;
  if (error instanceof WebAuthnError) {
    return error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'
      ? 'This device already has a passkey for this site. Sign in with it instead.'
      : 'No passkey was used. Try again when you are ready.';
  }
  return 'The server could not be reached. Check your connection, then try again.';
}
