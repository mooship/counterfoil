import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  GrantType,
  OAuthAuthorizationServer,
  type OAuthAuthorizationServerOptions,
  OAuthError,
  OAuthResourceServer,
} from '@cloudflare/workers-oauth-provider';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { noteUse } from '#application/connected-apps/note-use.ts';
import type { LoggedCode } from '#application/error.ts';
import type { Authorisation } from '#application/ports/authorisation.ts';
import type {
  CallingApp,
  ConnectedApp,
  ConnectedAppStore,
} from '#application/ports/connected-apps.ts';
import type { Hash } from '#application/ports/hash.ts';
import { scopeSchema } from '#domain/access.ts';
import { clientNameFrom } from './client-name.ts';
import { isAllowedRedirect, isLocalRedirect } from './redirect.ts';
import { newKey, seal } from './seal.ts';

const HOUR_SECONDS = 60 * 60;
const DAY_SECONDS = 24 * HOUR_SECONDS;

/**
 * A stolen token is of use for this long at most, unless the owner ends the connection
 * first. Each new one costs two of the 1,000 writes a day that KV allows, and a copy of
 * Claude's details can be a third. So with an hour, an app that never rests makes 72 at most.
 */
const ACCESS_TOKEN_SECONDS = HOUR_SECONDS;
/** From the last time the app fetched a new token, as a session lasts from its last use. */
const IDLE_SECONDS = 30 * DAY_SECONDS;
/** Renewed at half of this, so never while a connection that rests may still come back. */
const REGISTRATION_SECONDS = 90 * DAY_SECONDS;

/**
 * How long KV may not know the latest refresh token. It says "60 seconds or more", so
 * this is more. A thief cannot make it start again: each refresh has another token as its latest.
 */
const KV_BEHIND_MS = 5 * 60 * 1000;

/**
 * Anyone may register an app, and each one is a write to KV. If those ran out, the
 * owner's own apps could no longer renew their tokens. So few are allowed, and one
 * that the owner does not approve is soon forgotten.
 */
const UNAPPROVED_SECONDS = HOUR_SECONDS;
const MOST_REGISTRATIONS = 10;
const REGISTRATIONS_COUNTED_FOR_MS = HOUR_SECONDS * 1000;

type Env = { OAUTH_KV: KVNamespace };

/** Told why something was refused where the status of the answer does not say so, for the log. */
type Note = (code: LoggedCode) => void;

type OAuthParts = {
  publicOrigin: string;
  kv: KVNamespace;
  apps: ConnectedAppStore;
  /** Addresses that apps may return to, besides Claude's and the owner's own computer. */
  redirectUris: readonly string[];
  now: () => Date;
  hash: Hash;
  answerMcp: (request: Request, app: CallingApp, note: Note) => Promise<Response>;
};

/**
 * Whose token or code this claims to be. The library makes them as `user:grant:secret`,
 * and as there is only one owner, each connection is a user of its own. So whether the
 * connection still stands is known before anything is read from KV or fetched.
 */
const connectionIn = (token: string) => token.split(':', 1)[0] ?? '';

const refuse = (error: string, status = 400, headers = {}) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/** The field that holds what a request to /token is made with, by its grant type. */
const heldIn = new Map([
  // Without one it is a revocation (RFC 7009).
  [null, 'token'],
  ['authorization_code', 'code'],
  ['refresh_token', 'refresh_token'],
]);

/**
 * What a request to /token holds, or the error to answer with. It says nothing twice and
 * carries one kind of token, so that what is checked here is what the library then uses.
 */
function readTokenRequest(body: string) {
  const fields = new URLSearchParams(body);
  // As the library reads it, for which an empty one is none.
  const grantType = fields.get('grant_type') || null;
  // An app may name several resources.
  const names = [...fields.keys()].filter((name) => name !== 'resource');
  if (new Set(names).size !== names.length) return 'invalid_request';
  const field = heldIn.get(grantType);
  if (!field) return 'unsupported_grant_type';
  if ([...heldIn.values()].some((other) => other !== field && fields.has(other)))
    return 'invalid_request';
  const held = fields.get(field);
  return held ? { fields, field, held } : 'invalid_request';
}

const isBasic = (authorization: string | null) => /^basic(\s|$)/i.test(authorization ?? '');

/** Who a signed request says it is from. The library checks the signature. */
function issuerOf(assertion: string | null): string | null {
  try {
    const claims = JSON.parse(isoBase64URL.toUTF8String(assertion?.split('.')[1] ?? ''));
    return typeof claims?.iss === 'string' ? claims.iss : null;
  } catch {
    return null;
  }
}

/**
 * The app that a request says it is from, in its credentials or else in its fields, read as the
 * library reads them. Null if it names none, or its credentials cannot be read.
 */
function clientIn(request: Request, fields: URLSearchParams): string | null {
  const authorization = request.headers.get('Authorization');
  if (authorization === null || !isBasic(authorization))
    return fields.get('client_id') || issuerOf(fields.get('client_assertion'));
  try {
    const [name, secret] = atob(authorization.slice('Basic'.length).trim()).split(':');
    return secret === undefined ? null : decodeURIComponent(name?.replaceAll('+', ' ') ?? '');
  } catch {
    return null;
  }
}

/** As much of the library's record of a connection in KV as is read here. A test holds it to it. */
type Grant = {
  authCodeId?: string;
  refreshTokenId?: string;
  previousRefreshTokenId?: string;
};

/**
 * Whether the library refused a refresh token because KV does not have it, which it says
 * only in words. A test fails if it changes them. Any other refusal is not about the token.
 */
async function isUnknownToKv(response: Response): Promise<boolean> {
  if (response.status !== 400) return false;
  const { error_description: words } = (await response.clone().json()) as Record<string, string>;
  return words === 'Invalid refresh token' || words === 'Grant not found';
}

/** The same request, with what it holds as the library knows it. */
function withField(request: Request, fields: URLSearchParams, field: string, value: string) {
  fields.set(field, value);
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: fields,
  });
}

/** `invalid_grant` would make an app give up its tokens. This makes it try again. */
const refuseForNow = (seconds: number) =>
  refuse('temporarily_unavailable', 503, { 'Retry-After': String(seconds) });

export function createOAuth({
  publicOrigin,
  kv,
  apps,
  redirectUris,
  now,
  hash,
  answerMcp,
}: OAuthParts): Authorisation & {
  answer(request: Request, note: Note, begunAt: Date): Promise<Response>;
} {
  const env: Env = { OAUTH_KV: kv };
  /**
   * For requests to connect, which any site can have the owner's browser make. The library
   * deletes its copy of an app's details when they have moved or gone, though there never
   * was one, and KV allows 1,000 of those a day too. Nothing else here deletes.
   */
  const askingEnv: Env = {
    OAUTH_KV: {
      get: kv.get.bind(kv),
      put: kv.put.bind(kv),
      delete: async () => {},
    } as unknown as KVNamespace,
  };
  const resource = `${publicOrigin}/mcp`;
  const isAllowed = (uri: string) => isAllowedRedirect(uri, redirectUris);

  const options: OAuthAuthorizationServerOptions<Env> = {
    issuer: publicOrigin,
    resources: [resource],
    tokenEndpoint: `${publicOrigin}/token`,
    clientRegistrationEndpoint: `${publicOrigin}/register`,
    scopesSupported: scopeSchema.options,
    clientIdMetadataDocumentEnabled: true,
    // A copy for when an app's site does not answer is a write to KV. Any site can have the
    // owner's browser ask about any number of apps, so only Claude's details are worth one.
    clientIdMetadataDocumentFallback: {
      eligible: (url) => URL.parse(url)?.hostname === 'claude.ai',
    },
    accessTokenTTL: ACCESS_TOKEN_SECONDS,
    refreshTokenTTL: IDLE_SECONDS,
    refreshTokenIdleTTL: IDLE_SECONDS,
    clientRegistrationTTL: REGISTRATION_SECONDS,
    // The library would write each error to the log, which holds only what LogEntry lists.
    onError() {},
  };
  const server = new OAuthAuthorizationServer<Env>(options);

  /**
   * The same server, but its registrations are soon forgotten. When such an app collects
   * its first tokens, which takes the owner's approval, `server` renews its registration
   * for the longer time.
   */
  const registrar = new OAuthAuthorizationServer<Env>({
    ...options,
    clientRegistrationTTL: UNAPPROVED_SECONDS,
    async clientRegistrationCallback({ clientMetadata }) {
      // The library has already checked that this is a list of addresses.
      const { redirect_uris: uris } = clientMetadata as { redirect_uris: string[] };
      if (!uris.some(isAllowed)) {
        return {
          code: 'invalid_redirect_uri',
          description: 'None of the redirect_uris is allowed by this server.',
        };
      }
      const time = now();
      const isCounted = await apps.countRegistration({
        now: time,
        since: new Date(time.getTime() - REGISTRATIONS_COUNTED_FOR_MS),
        most: MOST_REGISTRATIONS,
      });
      if (isCounted) return undefined;
      return {
        code: 'temporarily_unavailable',
        description: 'Too many apps have registered. Try again in an hour.',
        status: 429,
      };
    },
  });

  const mcp = new OAuthResourceServer<Env & { note: Note; begunAt: Date }, { app: ConnectedApp }>({
    resourceMetadata: { resource, authorization_servers: [publicOrigin] },
    // What an app is told to ask for. The owner may still grant less.
    requiredScopes: scopeSchema.options,
    validateToken: () => async (_resource, token) => {
      const app = await apps.find(connectionIn(token), now());
      const checked = app && (await server.validateToken(resource, token, env));
      if (!checked) return null;
      await noteUse(apps, app, now());
      return { ...checked, props: { app } };
    },
    handler: {
      fetch: (request, { note, begunAt }, { auth, props: { app } }) => {
        const scopes = app.scopes.filter((scope) => auth.scope.includes(scope));
        return answerMcp(
          request,
          { clientId: app.clientId, clientName: app.clientName, scopes, begunAt },
          note,
        );
      },
    },
  });

  // Nothing here leaves work for after the response, and the library writes to this object.
  const context = () => ({}) as ExecutionContext;

  /**
   * The server for one request to /token by `app`, as it was read just before. The callback
   * runs once a code or refresh token has passed every check of the library's, and before
   * the library writes to KV. KV cannot say which of two uses came first, so the database does.
   */
  function createTokenServer(app: ConnectedApp, renewal: { now: Date; expiresAt: Date }) {
    return new OAuthAuthorizationServer<Env>({
      ...options,
      async tokenExchangeCallback({ grantType }) {
        if (grantType !== GrantType.AUTHORIZATION_CODE) {
          if (await apps.renew(app.id, app.expiresAt, renewal)) return;
          // Another refresh was quicker. The app may have sent both, so this one is to try again.
          throw new OAuthError('temporarily_unavailable', {
            description: 'Another refresh is under way.',
            statusCode: 503,
            headers: { 'Retry-After': '1' },
          });
        }
        if (await apps.connect(app.id, renewal)) return;
        // The code was used twice at once. The library removes its own record of the
        // connection when this refuses, so ours goes too.
        await apps.remove(app.id);
        throw new OAuthError('invalid_grant', { description: 'This connection has ended.' });
      },
    });
  }

  /**
   * The grant of this connection that a code or refresh token names. The token proves nothing
   * until its hash has been found in it.
   */
  async function grantNamedBy(app: ConnectedApp, token: string): Promise<Grant | null> {
    const [, grantId, secret] = token.split(':');
    if (!secret) return null;
    return kv.get<Grant>(`grant:${app.id}:${grantId}`, { type: 'json' });
  }

  async function isCodeOf(app: ConnectedApp, code: string): Promise<boolean> {
    const grant = await grantNamedBy(app, code);
    return grant?.authCodeId === (await hash(code));
  }

  /**
   * A refresh token as the library made it, without the MAC that was added when it was given
   * out. Null if this connection was never given it, however long ago. Only hashes are
   * compared, so the time taken tells nothing.
   */
  async function unseal(key: string, given: string): Promise<string | null> {
    const token = given.slice(0, Math.max(given.lastIndexOf('.'), 0));
    return (await hash(await seal(key, token))) === (await hash(given)) ? token : null;
  }

  /**
   * The refresh token to give the library for the one that was sent, or null to refuse it.
   *
   * A connection from before there were MACs goes on without, for the year that it has at most.
   * Nothing tells its replaced tokens from made-up ones that name its grant, so the library gets
   * to see both, and both end it. To let them pass would leave a thief connected.
   */
  async function refreshTokenOf(app: ConnectedApp, given: string): Promise<string | null> {
    // It has not collected its first tokens, so it was given none.
    if (app.connectedAt === null) return null;
    if (app.refreshTokenKey !== null) return unseal(app.refreshTokenKey, given);
    const isLatest = (await hash(given)) === app.refreshTokenHash;
    return isLatest || (await grantNamedBy(app, given)) ? given : null;
  }

  /** The same for a token of either kind that is to be revoked, which is never in doubt. */
  async function revocableTokenOf(app: ConnectedApp, given: string): Promise<string | null> {
    // It looks under the connection that the token names, which is how `app` was found.
    if (await server.getOAuthApi(env).unwrapToken(given)) return given;
    if (app.refreshTokenKey !== null) return unseal(app.refreshTokenKey, given);
    const id = await hash(given);
    const grant = await grantNamedBy(app, given);
    const known = [app.refreshTokenHash, grant?.refreshTokenId, grant?.previousRefreshTokenId];
    return known.includes(id) ? given : null;
  }

  /**
   * Ends the connection of an app that asks to. An app has to say who it is, but whether there
   * was anything to end is not told (RFC 7009).
   */
  async function revoke(
    request: Request,
    app: ConnectedApp | null,
    fields: URLSearchParams,
    given: string,
  ): Promise<Response> {
    const clientId = clientIn(request, fields);
    if (!clientId) {
      // Whoever used that scheme is answered in it (RFC 6749, 5.2).
      const headers = isBasic(request.headers.get('Authorization'))
        ? { 'WWW-Authenticate': 'Basic realm="OAuth"' }
        : {};
      return refuse('invalid_client', 401, headers);
    }
    const token = app?.clientId === clientId ? await revocableTokenOf(app, given) : null;
    if (!app || token === null) return new Response(null);
    // The library checks the secret of an app that has one.
    const response = await server.fetch(withField(request, fields, 'token', token), env, context());
    if (!response.ok) return response;
    await apps.remove(app.id);
    return new Response(null);
  }

  /**
   * Turns away whoever holds nothing of a live connection, before the library sees the
   * request. It would first look up the client, which for an unknown one can mean fetching
   * an address of the sender's choice and storing a copy of what is there. Nothing is
   * changed for a code or token that this connection was not given.
   */
  async function answerToken(request: Request, body: string): Promise<Response> {
    const read = readTokenRequest(body);
    if (typeof read === 'string') return refuse(read);
    const { fields, field, held } = read;
    const app = await apps.find(connectionIn(held), now());

    if (field === 'token') return revoke(request, app, fields, held);
    if (!app) return refuse('invalid_grant');
    const isCode = field === 'code';
    const known = isCode ? (await isCodeOf(app, held)) && held : await refreshTokenOf(app, held);
    if (!known) return refuse('invalid_grant');
    // A used code or an old refresh token in someone's hands means that it was copied, and
    // nothing says which of the two holders is the app. So neither keeps the connection.
    if (isCode && app.connectedAt !== null) {
      await apps.remove(app.id);
      return refuse('invalid_grant');
    }
    const time = now();
    // Always later than before, even within a millisecond, because it tells two renewals apart.
    const expiresAt = new Date(
      Math.max(time.getTime() + IDLE_SECONDS * 1000, app.expiresAt.getTime() + 1),
    );
    const response = await createTokenServer(app, { now: time, expiresAt }).fetch(
      withField(request, fields, field, known),
      env,
      context(),
    );
    if (response.ok) {
      const tokens = (await response.json()) as { refresh_token: string };
      const issued = tokens.refresh_token;
      const refreshTokenKey = isCode ? newKey() : app.refreshTokenKey;
      // Before the token is given out. If it fails, the app still has the token that it sent,
      // which goes on working, and nobody has the new one.
      const isKept = await apps.keepRefreshToken(app.id, expiresAt, {
        refreshTokenHash: await hash(issued),
        refreshTokenKey,
      });
      if (!isKept) return refuseForNow(1);
      const given = refreshTokenKey === null ? issued : await seal(refreshTokenKey, issued);
      return Response.json({ ...tokens, refresh_token: given }, response);
    }
    if (isCode || !(await isUnknownToKv(response))) return response;
    // Either KV is behind and this is the app with its latest token, or the token has been
    // replaced and was copied.
    const issuedAt = app.expiresAt.getTime() - IDLE_SECONDS * 1000;
    const isLatest = (await hash(known)) === app.refreshTokenHash;
    if (isLatest && time.getTime() - issuedAt < KV_BEHIND_MS) return refuseForNow(60);
    await apps.remove(app.id);
    return refuse('invalid_grant');
  }

  return {
    async readRequest(query) {
      const api = server.getOAuthApi(askingEnv);
      try {
        const asked = await api.parseAuthRequest(new Request(`${publicOrigin}/authorize?${query}`));
        if (!isAllowed(asked.redirectUri)) return { ok: false, redirectTo: null };
        // The library lets an app that has a secret do without.
        if (!asked.codeChallenge) {
          return {
            ok: false,
            redirectTo: authorizationErrorRedirect(
              asked,
              'invalid_request',
              'A code_challenge is required.',
            ),
          };
        }
        const { clientName, clientDomain } = await api.describeConsent(asked);
        const { host, origin } = new URL(asked.redirectUri);
        return {
          ok: true,
          request: {
            clientId: asked.clientId,
            // The library puts the ID where there is no name.
            clientName: clientNameFrom(clientName === asked.clientId ? undefined : clientName),
            publishedBy: clientDomain ?? null,
            redirect: { host, origin, isLocal: isLocalRedirect(asked.redirectUri) },
            wantsToWrite: asked.scope.length === 0 || asked.scope.includes('library:write'),
            async grant(id, scopes) {
              const { redirectTo } = await api.completeAuthorization({
                request: asked,
                userId: id,
                scope: scopes,
                metadata: {},
                props: {},
                // There are none, because the connection is new.
                revokeExistingGrants: false,
              });
              return redirectTo;
            },
            decline: () => authorizationErrorRedirect(asked, 'access_denied'),
          },
        };
      } catch (error) {
        if (error instanceof CimdFetchError) return { ok: false, redirectTo: null };
        if (!(error instanceof AuthorizationError)) throw error;
        const { redirectUri, redirectTo } = error;
        const mayBeTold = redirectUri !== undefined && isAllowed(redirectUri);
        return { ok: false, redirectTo: (mayBeTold && redirectTo) || null };
      }
    },

    async answer(request, note, begunAt) {
      const { pathname, search } = new URL(request.url);
      // Read here, because the library answers a body cut off for its size as if it were broken.
      const body = request.body ? await request.text() : null;
      // At the instance's own address, which is what the library compares with.
      const asked = new Request(`${publicOrigin}${pathname}${search}`, {
        method: request.method,
        headers: request.headers,
        body,
      });
      if (pathname === '/mcp' || pathname.startsWith('/.well-known/oauth-protected-resource'))
        return mcp.fetch(asked, { ...env, note, begunAt }, context());
      if (pathname === '/register') {
        const response = await registrar.fetch(asked, env, context());
        // Only the limit on registrations answers with this status.
        if (response.status === 429)
          response.headers.set('Retry-After', String(REGISTRATIONS_COUNTED_FOR_MS / 1000));
        return response;
      }
      const isForm = /^application\/x-www-form-urlencoded\s*(;|$)/i.test(
        request.headers.get('Content-Type') ?? '',
      );
      return pathname === '/token' && body !== null && isForm
        ? answerToken(asked, body)
        : server.fetch(asked, env, context());
    },
  };
}
