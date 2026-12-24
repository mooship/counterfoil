import type { Context, MiddlewareHandler } from 'hono';
import type { Session } from '#application/ports/sign-in-store.ts';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { recogniseSession } from '#application/sign-in/session.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { networkOf } from './network.ts';
import type { SessionCookie } from './session-cookie.ts';

const readingMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const isWrite = ({ req }: Context) => !readingMethods.has(req.method);

/**
 * Browsers say which site a request comes from. Another one cannot read what is here, but
 * by opening an address again and again in the owner's browser it could use up what the
 * database may read in a day. A request that says nothing is not from such a browser.
 */
export const refuseOtherSites: MiddlewareHandler<ApiEnvironment> = async (context, next) => {
  const site = context.req.header('Sec-Fetch-Site') ?? 'none';
  return site === 'same-origin' || site === 'none' ? next() : failure(context, 'wrong_origin');
};

/** A write must come from this app's own pages. One that does not say where it comes from is refused. */
export function requireOwnOrigin(publicOrigin: string): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
    if (isWrite(context) && context.req.header('Origin') !== publicOrigin)
      return failure(context, 'wrong_origin');
    return next();
  };
}

/**
 * Counts writes only. Any site can make the owner's browser read from here, with an
 * image say, and would use up the owner's attempts. If `allowAttempt` throws, the
 * request fails, so no attempt goes uncounted when counting is broken.
 */
export function limitAttempts(
  allowAttempt: (key: string) => Promise<boolean>,
  kind: string,
): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
    if (!isWrite(context)) return next();
    const address = context.req.header('CF-Connecting-IP') ?? 'unknown';
    if (!(await allowAttempt(`${kind} ${networkOf(address)}`)))
      return failure(context, 'too_many_attempts');
    return next();
  };
}

/** The session of whoever sends this, with its cookie renewed if it is time to. */
export async function readSession(
  context: Context,
  ports: SignInPorts,
  cookie: SessionCookie,
): Promise<Session | undefined> {
  const token = cookie.read(context);
  const used = token ? await recogniseSession(ports, token) : undefined;
  if (!token || !used) return undefined;
  if (used.isRenewed) cookie.write(context, token, used.session.expiresAt, ports.now());
  return used.session;
}

export function requireSession(
  ports: SignInPorts,
  cookie: SessionCookie,
): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
    const session = await readSession(context, ports, cookie);
    if (!session) return failure(context, 'not_signed_in');
    context.set('session', session);
    return next();
  };
}
