import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { matchedRoutes } from 'hono/route';
import { checkHealth } from '#application/check-health.ts';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import type { LoggedCode } from '#application/error.ts';
import type { HealthPorts } from '#application/ports/health.ts';
import type { Images } from '#application/ports/images.ts';
import type { LibraryCopy } from '#application/ports/library-copy.ts';
import type { LibraryDeletion } from '#application/ports/library-deletion.ts';
import type { LibraryImport } from '#application/ports/library-import.ts';
import { licenceAddress } from '#domain/source.ts';
import {
  limitAttempts,
  refuseOtherSites,
  requireOwnOrigin,
  requireSession,
} from './auth/guards.ts';
import { ownerRoutes } from './auth/owner-routes.ts';
import { publicAuthRoutes } from './auth/public-routes.ts';
import { createSessionCookie } from './auth/session-cookie.ts';
import { describeBug } from './bug.ts';
import { connectedAppRoutes } from './connect/app-routes.ts';
import { consentRoutes } from './connect/consent-routes.ts';
import { sendOAuthFailure } from './connect/oauth-failure.ts';
import { type LoadPage, sendProblem } from './connect/page.ts';
import { deletionRoutes } from './delete/routes.ts';
import { exportRoutes } from './export/routes.ts';
import { type ApiEnvironment, failure } from './failure.ts';
import { imageRoutes } from './image/routes.ts';
import { importRoutes } from './import/routes.ts';
import { type LibraryPorts, libraryRoutes } from './library/routes.ts';
import { manifest } from './manifest.ts';
import { securityHeaders } from './security-headers.ts';
import { type SettingsPorts, settingsRoutes } from './settings/routes.ts';

const MAX_BODY_BYTES = 100 * 1024;
/**
 * For a part of an import alone. The app keeps parts far smaller, but one record cannot be cut in
 * two, and a change holds a whole title twice.
 */
const MAX_PART_BYTES = 1024 * 1024;
const PART_PATH = '/api/import/part';

/** Everything a log line may hold (SPEC.md 14.2). The route is the pattern, never the address asked for. */
export type LogEntry = {
  requestId: string;
  route: string;
  status: number;
  durationMs: number;
  errorCode?: LoggedCode;
  /** These two are of a bug alone. Never its message. */
  errorType?: string;
  errorStack?: string[];
};

/** What a correctly configured instance brings. */
type Instance = {
  instanceName: string;
  publicOrigin: string;
  /** Where the source of what is running is. */
  sourceUrl: string;
  ports: ConnectPorts;
  library: LibraryPorts;
  settings: SettingsPorts;
  health: HealthPorts;
  /** What the owner's own copies of the library are read from. */
  copy: LibraryCopy;
  /** Where such a copy waits until it becomes the library. */
  imports: LibraryImport;
  /** What removes everything but the way back in. */
  deletion: LibraryDeletion;
  /** What the providers' images are read through. */
  images: Images;
  /** Answers at the addresses that apps use, which OAuth and MCP lay down. */
  oauth: {
    /** `note` is told why a tool refused, which an app is told in an answer with status 200. */
    answer(request: Request, note: (code: LoggedCode) => void, begunAt: Date): Promise<Response>;
  };
  /** The HTML of the app, which the consent page is made from. */
  loadPage: LoadPage;
  /** Whether one more attempt is allowed for this key. */
  allowAttempt: (key: string) => Promise<boolean>;
  /** The same for the MCP server, which an app calls far more often than anyone signs in. */
  allowMcpRequest: (key: string) => Promise<boolean>;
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
    // Read before anything is checked: a session that a deletion ends was open before it.
    context.set('begunAt', new Date(startedAt));
    await next();
    const route = matchedRoutes(context).findLast(({ path }) => !path.endsWith('/*'))?.path;
    const errorCode = context.get('errorCode');
    // A monitor asks once a minute, which would bury what else the log holds.
    if (route === '/health' && context.res.status === 200) return;
    log({
      requestId: newRequestId(),
      route: route ?? 'unmatched',
      status: context.res.status,
      durationMs: now() - startedAt,
      ...(errorCode && { errorCode }),
      ...context.get('bug'),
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

  api.on('ALL', ['/token', '/register'], (context, next) => {
    context.set('sendFailure', sendOAuthFailure);
    return next();
  });
  if (instance) {
    api.use('/authorize', (context, next) => {
      context.set('sendFailure', sendProblem(instance.loadPage));
      return next();
    });
  }

  api.use((context, next) => (instance ? next() : failure(context, 'misconfigured')));
  const limitTo = (maxSize: number) =>
    bodyLimit({ maxSize, onError: (context) => failure(context, 'too_large') });
  const [limitBody, limitPart] = [limitTo(MAX_BODY_BYTES), limitTo(MAX_PART_BYTES)];
  api.use((context, next) =>
    context.req.path === PART_PATH ? limitPart(context, next) : limitBody(context, next),
  );

  if (instance) {
    const { instanceName, publicOrigin, ports, library, settings, oauth, loadPage } = instance;
    const { allowAttempt, allowMcpRequest, copy, imports, deletion, images } = instance;
    const cookie = createSessionCookie(publicOrigin);
    const needsSession = requireSession(ports, cookie);
    api.use('/api/*', refuseOtherSites, requireOwnOrigin(publicOrigin));
    api.use('/api/auth/*', limitAttempts(allowAttempt, 'sign-in'));
    // Every other route is private unless named here, so that forgetting to protect one is not possible.
    api.use('/api/*', (context, next) =>
      context.req.path.startsWith('/api/auth/') ? next() : needsSession(context, next),
    );
    api.route('/api/auth', publicAuthRoutes(ports, cookie));
    api.route('/api', connectedAppRoutes(ports));
    api.route('/api', ownerRoutes(ports, cookie));
    api.route('/api', settingsRoutes(settings));
    api.route('/api', exportRoutes(ports, { copy, ...settings }));
    api.route('/api', importRoutes({ ...ports, imports }));
    api.route('/api', deletionRoutes({ ...ports, deletion }, cookie));
    api.route('/api', libraryRoutes(library));
    api.route('/api/image', imageRoutes({ library: library.library, images }));

    api.use('/authorize', requireOwnOrigin(publicOrigin), limitAttempts(allowAttempt, 'authorize'));
    api.route('/authorize', consentRoutes({ instanceName, ports, cookie, loadPage, allowAttempt }));

    // An app calls these from servers of its own, so they have no session, cookie or origin.
    const answerApp = (context: Context<ApiEnvironment>) =>
      oauth.answer(context.req.raw, (code) => context.set('errorCode', code), context.var.begunAt);
    api.all('/token', limitAttempts(allowAttempt, 'token'), answerApp);
    api.all('/register', limitAttempts(allowAttempt, 'register'), answerApp);
    api.all('/mcp', limitAttempts(allowMcpRequest, 'mcp'), answerApp);
    api.all('/.well-known/oauth-authorization-server', answerApp);
    api.all('/.well-known/oauth-protected-resource/mcp', answerApp);

    // For a monitor, so it needs no session and says nothing of why.
    api.get('/health', async (context) => {
      if (await checkHealth(instance.health)) return context.json({ status: 'ok' });
      context.set('errorCode', 'database_unavailable');
      return context.json({ status: 'unavailable' }, 503);
    });

    api.get('/manifest.webmanifest', (context) =>
      context.body(JSON.stringify(manifest(instanceName)), 200, {
        'Content-Type': 'application/manifest+json',
      }),
    );

    // For anyone who can open the app, so they need no session.
    api.get('/source', (context) => context.redirect(instance.sourceUrl));
    api.get('/source/licence', (context) => context.redirect(licenceAddress(instance.sourceUrl)));
  }

  api.get('/healthz', (context) => context.json({ status: 'ok' }));

  api.notFound((context) => failure(context, 'not_found'));
  api.onError((error, context) => {
    context.set('bug', describeBug(error));
    return failure(context, 'internal');
  });

  return api;
}
