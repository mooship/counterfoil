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
import { noteUse } from '#application/connected-apps/note-use.ts';
import type { Authorisation } from '#application/ports/authorisation.ts';
import type {
  CallingApp,
  ConnectedApp,
  ConnectedAppStore,
} from '#application/ports/connected-apps.ts';
import { scopeSchema } from '#domain/access.ts';
import { clientNameFrom } from './client-name.ts';
import { isAllowedRedirect, isLocalRedirect } from './redirect.ts';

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
 * How long KV may still show a connection as it was before its latest refresh. It says
 * "60 seconds or more", so this is more.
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

type OAuthParts = {
  publicOrigin: string;
  kv: KVNamespace;
  apps: ConnectedAppStore;
  /** Addresses that apps may return to, besides Claude's and the owner's own computer. */
  redirectUris: readonly string[];
  now: () => Date;
  answerMcp: (request: Request, app: CallingApp) => Promise<Response>;
};

/**
 * Whose token or code this claims to be. The library makes them as `user:grant:secret`,
 * and as there is only one owner, each connection is a user of its own. So whether the
 * connection still stands is known before anything is read from KV or fetched.
 */
const connectionIn = (token: string) => token.split(':', 1)[0] ?? '';

const refuse = (error: string, status = 400, headers = {}) =>
  Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/**
 * Why the library refused a refresh token, which it says only in words. A test fails if
 * it changes them. Any other refusal is not about the token.
 */
async function reasonFor(response: Response): Promise<'unknown_token' | 'no_record' | undefined> {
  if (response.status !== 400) return undefined;
  const { error_description: words } = (await response.clone().json()) as Record<string, string>;
  if (words === 'Invalid refresh token') return 'unknown_token';
  return words === 'Grant not found' ? 'no_record' : undefined;
}

export function createOAuth({
  publicOrigin,
  kv,
  apps,
  redirectUris,
  now,
  answerMcp,
}: OAuthParts): Authorisation & { answer(request: Request): Promise<Response> } {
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

    // Runs once a code or refresh token has passed every check of the library's. KV
    // cannot say which of two uses came first, so the database does. The library
    // removes its own record of the connection when this refuses, so ours goes too.
    async tokenExchangeCallback({ grantType, userId }) {
      const time = now();
      const renewal = { now: time, expiresAt: new Date(time.getTime() + IDLE_SECONDS * 1000) };
      const isGood =
        grantType === GrantType.AUTHORIZATION_CODE
          ? await apps.connect(userId, renewal)
          : await apps.renew(userId, renewal);
      if (isGood) return;
      await apps.remove(userId);
      throw new OAuthError('invalid_grant', { description: 'This connection has ended.' });
    },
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

  const mcp = new OAuthResourceServer<Env, { app: ConnectedApp }>({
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
      fetch: (request, _env, { auth, props: { app } }) =>
        answerMcp(request, {
          clientId: app.clientId,
          clientName: app.clientName,
          scopes: app.scopes.filter((scope) => auth.scope.includes(scope)),
        }),
    },
  });

  // Nothing here leaves work for after the response, and the library writes to this object.
  const context = () => ({}) as ExecutionContext;

  /**
   * Turns away whoever holds nothing of a live connection, at the cost of one read. The
   * library would first look up the client, which for an unknown one can mean fetching
   * an address of the sender's choice and storing a copy of what is there.
   */
  async function answerToken(request: Request, body: string): Promise<Response> {
    const fields = new URLSearchParams(body);
    const grantType = fields.get('grant_type');
    const held = fields.get('code') ?? fields.get('refresh_token') ?? fields.get('token');
    if (held === null) return refuse(grantType ? 'unsupported_grant_type' : 'invalid_request');
    const app = await apps.find(connectionIn(held), now());

    if (grantType === null) {
      // Revocation (RFC 7009), whose answer is the same whether or not there was anything to end.
      if (app) await apps.remove(app.id);
      return new Response(null);
    }
    if (!app) return refuse('invalid_grant');
    // A used code or an old refresh token in someone's hands means that it was copied, and
    // nothing says which of the two holders is the app. So neither keeps the connection.
    if (grantType === 'authorization_code' && app.connectedAt !== null) {
      await apps.remove(app.id);
      return refuse('invalid_grant');
    }
    const response = await server.fetch(request, env, context());
    const reason = grantType === 'refresh_token' ? await reasonFor(response) : undefined;
    if (reason === undefined) return response;
    // Just after a refresh, KV may not know the newest token yet, and the app may be the one
    // that asks. `invalid_grant` would make it give up for good, so it is told to wait. An old
    // token that a thief tries in these minutes is refused as well, but ends nothing.
    const refreshedAt = app.expiresAt.getTime() - IDLE_SECONDS * 1000;
    if (now().getTime() - refreshedAt < KV_BEHIND_MS)
      return refuse('temporarily_unavailable', 503, { 'Retry-After': '60' });
    if (reason === 'unknown_token') await apps.remove(app.id);
    return response;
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

    async answer(request) {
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
        return mcp.fetch(asked, env, context());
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
