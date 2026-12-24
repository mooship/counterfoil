import type { Context, MiddlewareHandler } from 'hono';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { recogniseSession } from '#application/sign-in/session.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { networkOf } from './network.ts';
import type { SessionCookie } from './session-cookie.ts';

const readingMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const isWrite = ({ req }: Context) => !readingMethods.has(req.method);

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
): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
    if (!isWrite(context)) return next();
    const address = context.req.header('CF-Connecting-IP') ?? 'unknown';
    if (!(await allowAttempt(`sign-in ${networkOf(address)}`)))
      return failure(context, 'too_many_attempts');
    return next();
  };
}

export function requireSession(
  ports: SignInPorts,
  cookie: SessionCookie,
): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
    const token = cookie.read(context);
    const used = token ? await recogniseSession(ports, token) : undefined;
    if (!token || !used) return failure(context, 'not_signed_in');
    if (used.isRenewed) cookie.write(context, token, used.session.expiresAt, ports.now());
    context.set('session', used.session);
    return next();
  };
}
