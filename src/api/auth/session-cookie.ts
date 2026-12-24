import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';

export type SessionCookie = {
  read(context: Context): string | undefined;
  write(context: Context, token: string, expiresAt: Date, now: Date): void;
  clear(context: Context): void;
};

/**
 * Over HTTPS the cookie is always `__Host-` and `Secure`. Safari refuses a
 * `__Host-` cookie from http://localhost, the one address without HTTPS that the
 * configuration allows, so there it has a plain name and is not `Secure`.
 */
export function createSessionCookie(publicOrigin: string): SessionCookie {
  const secure = !publicOrigin.startsWith('http://localhost');
  const name = secure ? '__Host-session' : 'session';
  const write = (context: Context, token: string, maxAge: number) =>
    setCookie(context, name, token, { path: '/', secure, httpOnly: true, sameSite: 'Lax', maxAge });

  return {
    read: (context) => getCookie(context, name),
    write: (context, token, expiresAt, now) =>
      write(context, token, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)),
    clear: (context) => write(context, '', 0),
  };
}
