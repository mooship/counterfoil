import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { matchedRoutes } from 'hono/route';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { limitAttempts, requireOwnOrigin, requireSession } from './auth/guards.ts';
import { ownerRoutes } from './auth/owner-routes.ts';
import { publicAuthRoutes } from './auth/public-routes.ts';
import { createSessionCookie } from './auth/session-cookie.ts';
import { type ApiEnvironment, failure, type LoggedCode } from './failure.ts';
import { type LibraryPorts, libraryRoutes } from './library/routes.ts';
import { securityHeaders } from './security-headers.ts';

const MAX_BODY_BYTES = 100 * 1024;

/** Everything a log line may hold (SPEC.md 14.2). The route is the pattern, never the address asked for. */
export type LogEntry = {
  requestId: string;
  route: string;
  status: number;
  durationMs: number;
  errorCode?: LoggedCode;
};

/** What a correctly configured instance brings. */
type Instance = {
  publicOrigin: string;
  signIn: SignInPorts;
  library: LibraryPorts;
  /** Whether one more sign-in attempt is allowed for this key. */
  allowAttempt: (key: string) => Promise<boolean>;
};

type ApiOptions = {
  /** Undefined if the configuration is not valid, and then every request is refused. */
  instance: Instance | undefined;
  log: (entry: LogEntry) => void;
  now: () => number;
  newRequestId: () => string;
};

export function createApi({ instance, log, now, newRequestId }: ApiOptions) {
  const api = new Hono<ApiEnvironment>();

  api.use(async (context, next) => {
    const startedAt = now();
    await next();
    const route = matchedRoutes(context).findLast(({ path }) => !path.endsWith('/*'))?.path;
    const errorCode = context.get('errorCode');
    log({
      requestId: newRequestId(),
      route: route ?? 'unmatched',
      status: context.res.status,
      durationMs: now() - startedAt,
      ...(errorCode && { errorCode }),
    });
  });

  api.use(async (context, next) => {
    await next();
    // Only the missing ones: a route such as the consent page needs a policy of its own.
    for (const [name, value] of Object.entries({
      ...securityHeaders,
      'Cache-Control': 'no-store',
    })) {
      if (!context.res.headers.has(name)) context.header(name, value);
    }
  });

  api.use((context, next) =>
    instance ? next() : Promise.resolve(failure(context, 'misconfigured')),
  );
  api.use(
    bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (context) => failure(context, 'too_large') }),
  );

  if (instance) {
    const { publicOrigin, signIn, library, allowAttempt } = instance;
    const cookie = createSessionCookie(publicOrigin);
    const needsSession = requireSession(signIn, cookie);
    api.use('/api/*', requireOwnOrigin(publicOrigin));
    api.use('/api/auth/*', limitAttempts(allowAttempt));
    // Every other route is private unless named here, so that forgetting to protect one is not possible.
    api.use('/api/*', (context, next) =>
      context.req.path.startsWith('/api/auth/') ? next() : needsSession(context, next),
    );
    api.route('/api/auth', publicAuthRoutes(signIn, cookie));
    api.route('/api', ownerRoutes(signIn, cookie));
    api.route('/api', libraryRoutes(library));
  }

  api.get('/healthz', (context) => context.json({ status: 'ok' }));

  api.notFound((context) => failure(context, 'not_found'));
  api.onError((_error, context) => failure(context, 'internal'));

  return api;
}
