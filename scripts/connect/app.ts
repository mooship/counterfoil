import { createHash, randomBytes } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { Access } from '#domain/access.ts';
import type { Consent } from '#domain/consent.ts';
import type { Authenticator } from '../sign-in/authenticator.ts';
import { type Instance, publicOrigin } from '../sign-in/instance.ts';

export const claudeCallback = 'https://claude.ai/api/mcp/auth_callback';
export const mcpUrl = `${publicOrigin}/mcp`;
export const bothScopes = 'library:read library:write';

export type Tokens = { access_token: string; refresh_token: string; scope: string };
type Fields = Record<string, string | undefined>;

export const asForm = (fields: Fields) =>
  new URLSearchParams(
    Object.entries(fields).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

export const postForm = (instance: Instance, path: string, fields: Fields, headers = {}) =>
  instance.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: asForm(fields).toString(),
  });

export const register = (instance: Instance, details: object = {}) =>
  instance.request('/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Example assistant',
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: 'none',
      ...details,
    }),
  });

/** What the page at /authorize was told to show. */
export async function consentIn(response: Response): Promise<Consent> {
  const data = /<script type="application\/json" id="consent">(.*?)<\/script>/.exec(
    await response.text(),
  )?.[1];
  if (!data) throw new Error(`No consent in an answer with status ${response.status}`);
  return JSON.parse(data) as Consent;
}

/** An app that follows the rules, and the browser of the owner that it sends to the consent page. */
export function createApp(instance: Instance, clientId: string, redirectUri = claudeCallback) {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(8).toString('base64url');

  const queryWith = (changed: Fields = {}) =>
    asForm({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      scope: bothScopes,
      resource: mcpUrl,
      state,
      ...changed,
    }).toString();

  const open = (cookie: string, query = queryWith()) =>
    instance.request(`/authorize?${query}`, { headers: { Cookie: cookie } });

  async function tokenOn(cookie: string, query = queryWith()): Promise<string> {
    const consent = await consentIn(await open(cookie, query));
    if (consent.kind !== 'ask') throw new Error(`The page shows ${JSON.stringify(consent)}`);
    return consent.token;
  }

  const prove = async (
    cookie: string,
    device: Authenticator,
    access: Access,
    query = queryWith(),
  ) =>
    JSON.stringify(
      device.prove(
        await instance.askFor('/api/connected-apps/connection-options', {
          cookie,
          body: { query, access },
        }),
      ),
    );

  const answer = (cookie: string, fields: Fields, headers = {}) =>
    postForm(instance, '/authorize', fields, { Origin: publicOrigin, Cookie: cookie, ...headers });

  /** The owner lets the app in. Returns the code it gets. */
  async function approve(
    cookie: string,
    device: Authenticator,
    access: Access = 'write',
    query = queryWith(),
  ): Promise<string> {
    const token = await tokenOn(cookie, query);
    const proof = await prove(cookie, device, access, query);
    const response = await answer(cookie, { query, token, access, proof, decision: 'connect' });
    const code = new URL(response.headers.get('Location') ?? 'about:blank').searchParams.get(
      'code',
    );
    if (!code) throw new Error(`Connecting answered ${response.status}`);
    return code;
  }

  const exchange = (code: string, changed: Fields = {}) =>
    postForm(instance, '/token', {
      grant_type: 'authorization_code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource: mcpUrl,
      code,
      ...changed,
    });

  const refresh = (refreshToken: string, changed: Fields = {}) =>
    postForm(instance, '/token', {
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
      ...changed,
    });

  return {
    clientId,
    state,
    verifier,
    queryWith,
    open,
    tokenOn,
    prove,
    answer,
    approve,
    exchange,
    refresh,

    async connect(cookie: string, device: Authenticator, access?: Access): Promise<Tokens> {
      return tokensIn(await exchange(await approve(cookie, device, access)));
    },
  };
}

export async function tokensIn(response: Response): Promise<Tokens> {
  if (!response.ok) throw new Error(`Tokens: ${response.status} ${await response.text()}`);
  return (await response.json()) as Tokens;
}

/** The least that an app can ask, which shows whether its token is good. */
export const callMcp = (
  instance: Instance,
  token?: string,
  headers = {},
  body: string = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
) =>
  instance.request('/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body,
  });

export const generations = ['2025-11-25', '2026-07-28'] as const;
type Generation = (typeof generations)[number];

/** The SDK's own client, connected to the Worker's fetch as an app of that generation. */
export async function connectClient(instance: Instance, token: string, generation: Generation) {
  const client = new Client(
    { name: 'example', version: '1.0.0' },
    {
      versionNegotiation: { mode: generation === '2025-11-25' ? 'legacy' : { pin: generation } },
    },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(mcpUrl), {
      fetch: async (url, init) => instance.request(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

export async function registeredApp(instance: Instance, details: object = {}, redirect?: string) {
  const response = await register(instance, {
    ...(redirect && { redirect_uris: [redirect] }),
    ...details,
  });
  if (!response.ok) throw new Error(`Registering answered ${response.status}`);
  const { client_id } = (await response.json()) as { client_id: string };
  return createApp(instance, client_id, redirect);
}
