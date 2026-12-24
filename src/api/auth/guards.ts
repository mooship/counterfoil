import type { MiddlewareHandler } from 'hono';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { recogniseSession } from '#application/sign-in/session.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { networkOf } from './network.ts';
import type { SessionCookie } from './session-cookie.ts';

const readingMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/** A write must come from this app's own pages. One that does not say where it comes from is refused. */
export function requireOwnOrigin(publicOrigin: string): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
    const isWrite = !readingMethods.has(context.req.method);
    if (isWrite && context.req.header('Origin') !== publicOrigin)
      return failure(context, 'wrong_origin');
    return next();
  };
}

/** `allowAttempt` throwing fails the request, so no attempt goes uncounted when counting is broken. */
export function limitAttempts(
  allowAttempt: (key: string) => Promise<boolean>,
): MiddlewareHandler<ApiEnvironment> {
  return async (context, next) => {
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
