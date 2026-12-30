import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { type ErrorCode, errorMessages } from '#application/error.ts';
import type { Consent } from '#domain/consent.ts';
import { statuses } from '../failure.ts';
import { securityHeaders } from '../security-headers.ts';

export type LoadPage = () => Promise<string>;

const ROOT = '<div id="root"></div>';
/** What the build has the page fetch ahead of time for the app, which this page does not show. */
const APP_ONLY = /\s*<link [^>]*\bdata-app\b[^>]*>/g;

/**
 * The app's own page, with what it is to show written into it. Everything an app
 * chose for itself is in there, so no `<` is left that could end the element early.
 * The browser never runs the element, because its type is not a script's.
 */
function withConsent(html: string, consent: Consent): string {
  if (!html.includes(ROOT)) throw new Error('The page has no root element');
  const data = JSON.stringify(consent).replaceAll('<', '\\u003c');
  const element = `<script type="application/json" id="consent">${data}</script>`;
  return html.replace(APP_ONLY, '').replace(ROOT, () => element + ROOT);
}

/**
 * The headers that only this page needs. Browsers apply `form-action` to where a form
 * is redirected as well, so the way back to the app is allowed too, once it has been
 * checked. The form says where it comes from, which `no-referrer` would keep from it.
 */
export async function sendConsentPage(
  context: Context,
  loadPage: LoadPage,
  consent: Consent,
  { status = 200, redirectOrigin }: { status?: ContentfulStatusCode; redirectOrigin?: string } = {},
): Promise<Response> {
  const policy = securityHeaders['Content-Security-Policy'];
  return context.html(withConsent(await loadPage(), consent), status, {
    'Content-Security-Policy': redirectOrigin
      ? policy.replace("form-action 'self'", `form-action 'self' ${redirectOrigin}`)
      : policy,
    'Referrer-Policy': 'same-origin',
    'Cache-Control': 'no-store, no-transform',
  });
}

/**
 * Says on a page what went wrong. `query` offers the same request again. It is only ever
 * put after this app's own address, so it cannot lead elsewhere.
 */
export const sendProblem =
  (loadPage: LoadPage, query?: string) =>
  (context: Context, code: ErrorCode): Promise<Response> =>
    sendConsentPage(
      context,
      loadPage,
      {
        kind: 'problem',
        message: errorMessages[code],
        retry: query === undefined ? null : `/authorize?${query}`,
      },
      { status: statuses[code] },
    );
