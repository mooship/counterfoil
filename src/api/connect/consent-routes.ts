import { type Context, Hono } from 'hono';
import { z } from 'zod';
import { connectApp, declineApp, showConsent } from '#application/connected-apps/consent.ts';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { type ErrorCode, errorMessages } from '#application/error.ts';
import { accessSchema } from '#domain/access.ts';
import { passkeyProofSchema } from '#domain/passkey.ts';
import { readSession } from '../auth/guards.ts';
import type { SessionCookie } from '../auth/session-cookie.ts';
import { type ApiEnvironment, failureStatus } from '../failure.ts';
import { sendConsentPage } from './page.ts';

const querySchema = z.string().max(8000);

/** A page's form can send text only, so the proof arrives as JSON inside it. */
const proofSchema = z
  .string()
  .transform((text, { addIssue }) => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      addIssue('This is not JSON');
      return z.NEVER;
    }
  })
  .pipe(passkeyProofSchema);

const page = { query: querySchema, token: z.string().max(1000) };
const answerSchema = z.discriminatedUnion('decision', [
  z.strictObject({ ...page, decision: z.literal('cancel') }),
  z.strictObject({
    ...page,
    decision: z.literal('connect'),
    access: accessSchema,
    proof: proofSchema,
  }),
]);

/** The page where the owner lets an app in or turns it away. */
export function consentRoutes(
  ports: ConnectPorts,
  cookie: SessionCookie,
  loadPage: () => Promise<string>,
) {
  /** `query` is only ever put after this app's own address, so it cannot lead elsewhere. */
  const explain = (context: Context<ApiEnvironment>, code: ErrorCode, query?: string) => {
    context.set('errorCode', code);
    const retry = query === undefined ? null : `/authorize?${query}`;
    const consent = { kind: 'problem', message: errorMessages[code], retry } as const;
    return sendConsentPage(context, loadPage, consent, { status: failureStatus(code) });
  };

  return new Hono<ApiEnvironment>()
    .get('/', async (context) => {
      const session = await readSession(context, ports, cookie);
      // Signing in loads this same address again, so there is no address to return to
      // that someone could tamper with. Nothing about the app is looked up before then.
      if (!session) return sendConsentPage(context, loadPage, { kind: 'signed_out' });
      const query = new URL(context.req.url).search.slice(1);
      if (!querySchema.safeParse(query).success) return explain(context, 'app_refused');
      const shown = await showConsent(ports, session, query);
      if (shown.ok) {
        const { consent, redirectOrigin } = shown;
        return sendConsentPage(context, loadPage, consent, { redirectOrigin });
      }
      return shown.redirectTo === null
        ? explain(context, 'app_refused')
        : context.redirect(shown.redirectTo);
    })
    .post('/', async (context) => {
      const form = Object.fromEntries(new URLSearchParams(await context.req.text()));
      const { success, data: answer } = answerSchema.safeParse(form);
      if (!success) return explain(context, 'invalid_input');
      const session = await readSession(context, ports, cookie);
      if (!session) return explain(context, 'not_signed_in', answer.query);
      const answered =
        answer.decision === 'connect'
          ? await connectApp(ports, session, answer)
          : await declineApp(ports, session, answer);
      return answered.ok
        ? context.redirect(answered.redirectTo, 303)
        : explain(context, answered.code, answer.query);
    });
}
