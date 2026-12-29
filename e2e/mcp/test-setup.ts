/*
 * The SDK's own client, which finds the instance, registers and asks for access as any app does.
 * The owner answers in the browser, or with a passkey held by the test where the subject is what
 * comes after.
 */
import { randomBytes } from 'node:crypto';
import {
  Client,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from '@modelcontextprotocol/client';
import { createAuthenticator } from '../../scripts/sign-in/authenticator.ts';
import { expect, type Instance, isOnThisComputer } from '../test-setup.ts';

export const appName = 'Example assistant';

/** A program's own requests, which no browser holds back. */
const fetchHere: typeof fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!isOnThisComputer(url)) throw new Error(`Not on this computer: ${url.origin}`);
  return fetch(input, init);
};

/** Sends the owner to `url`, and gives back the address that the app is returned to. */
type Approve = (url: URL) => Promise<string>;

export async function connectApp(instance: Instance, redirectUrl: string, approve: Approve) {
  let information: StoredOAuthClientInformation | undefined;
  let tokens: StoredOAuthTokens | undefined;
  let verifier = '';
  let asked: URL | undefined;
  let discovered: OAuthDiscoveryState | undefined;
  const state = randomBytes(8).toString('base64url');
  const provider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: {
      client_name: appName,
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    state: () => state,
    clientInformation: () => information,
    saveClientInformation: (saved) => {
      information = saved;
    },
    tokens: () => tokens,
    saveTokens: (saved) => {
      tokens = saved;
    },
    redirectToAuthorization: (url) => {
      asked = url;
    },
    saveCodeVerifier: (saved) => {
      verifier = saved;
    },
    codeVerifier: () => verifier,
    // So that the client can hold the answer to the server that it asked.
    saveDiscoveryState: (found) => {
      discovered = found;
    },
    discoveryState: () => discovered,
    // What the client calls when the instance no longer takes a token, so that it asks again.
    invalidateCredentials: (scope) => {
      if (scope === 'all' || scope === 'tokens') tokens = undefined;
    },
  };
  const open = () => {
    const transport = new StreamableHTTPClientTransport(new URL(`${instance.origin}/mcp`), {
      authProvider: provider,
      fetch: fetchHere,
    });
    return { transport, client: new Client({ name: 'example', version: '1.0.0' }) };
  };

  const first = open();
  await expect(first.client.connect(first.transport)).rejects.toThrow(UnauthorizedError);
  if (!asked) throw new Error('The app was not sent to ask for access');
  const returned = new URL(await approve(asked)).searchParams;
  expect(returned.get('state')).toBe(state);
  await first.transport.finishAuth(returned);

  const { client, transport } = open();
  await client.connect(transport);
  return client;
}

/**
 * Connects an app with no browser: sets the instance up with a passkey that the test holds, signs
 * in with it and answers the consent page as that page would.
 */
export function connectWithoutBrowser(instance: Instance) {
  const { origin, setupToken } = instance;
  const device = createAuthenticator({ origin, rpId: 'localhost' });

  async function post(path: string, body: object, cookie = '') {
    const response = await fetchHere(`${origin}${path}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
    expect(response.ok, `${path} answered ${response.status}`).toBe(true);
    return response;
  }
  const optionsFrom = async (response: Response) =>
    ((await response.json()) as { options: { challenge: string } }).options;

  return connectApp(instance, 'http://127.0.0.1:1/callback', async (url) => {
    const name = 'Held by the test';
    const made = await optionsFrom(
      await post('/api/auth/setup/options', { token: setupToken, name }),
    );
    await post('/api/auth/setup', { token: setupToken, name, answer: device.make(made) });
    const proved = await optionsFrom(await post('/api/auth/sign-in/options', {}));
    const signedIn = await post('/api/auth/sign-in', { proof: device.prove(proved) });
    const cookie = signedIn.headers.getSetCookie()[0]?.split(';')[0] ?? '';

    const page = await (await fetchHere(url, { headers: { Cookie: cookie } })).text();
    const consent = /<script type="application\/json" id="consent">(.*?)<\/script>/.exec(page)?.[1];
    const { token } = JSON.parse(consent ?? '{}') as { token: string };
    const query = url.search.slice(1);
    const access = 'write';
    const options = await optionsFrom(
      await post('/api/connected-apps/connection-options', { query, access }, cookie),
    );
    const answer = await fetchHere(`${origin}/authorize`, {
      method: 'POST',
      redirect: 'manual',
      headers: { Origin: origin, Cookie: cookie },
      body: new URLSearchParams({
        query,
        token,
        access,
        proof: JSON.stringify(device.prove(options)),
        decision: 'connect',
      }),
    });
    return answer.headers.get('Location') ?? '';
  });
}
