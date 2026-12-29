import type { Context } from 'hono';
import { type ErrorCode, errorMessages, type LoggedCode } from '#application/error.ts';
import type { Session } from '#application/ports/sign-in-store.ts';
import type { describeBug } from './bug.ts';

export const statuses = {
  invalid_input: 400,
  app_refused: 400,
  import_unknown_file: 400,
  import_too_new: 400,
  import_damaged: 400,
  not_signed_in: 401,
  wrong_origin: 403,
  passkey_refused: 403,
  scope_needed: 403,
  setup_refused: 403,
  consent_expired: 403,
  export_expired: 403,
  not_found: 404,
  last_passkey: 409,
  key_reused: 409,
  library_changed: 409,
  library_not_empty: 409,
  import_gone: 409,
  not_all_saved: 207,
  too_large: 413,
  import_too_big: 413,
  too_many_attempts: 429,
  internal: 500,
  image_failed: 502,
  misconfigured: 503,
} as const satisfies Record<ErrorCode, number>;

type SendFailure = (context: Context, code: ErrorCode) => Response | Promise<Response>;

export type ApiEnvironment = {
  Variables: {
    /** When the request came in. */
    begunAt: Date;
    errorCode?: LoggedCode;
    /** Set if the failure was a bug. */
    bug?: ReturnType<typeof describeBug>;
    /** Set on every private route, before it runs. */
    session: Session;
    /** Set where whoever asks expects failures in another form than the API's. */
    sendFailure?: SendFailure;
  };
};

/** As long as the rate limits in cloudflare.config.ts count for. */
const RETRY_AFTER_SECONDS = 60;

const sendJson: SendFailure = (context, code) =>
  context.json({ error: { code, message: errorMessages[code] } }, statuses[code]);

/** The only way to report a failure, so that every one of a kind looks the same and is logged. */
export async function failure(
  context: Context<ApiEnvironment>,
  code: ErrorCode,
  send = context.get('sendFailure') ?? sendJson,
): Promise<Response> {
  context.set('errorCode', code);
  if (code === 'too_many_attempts') context.header('Retry-After', String(RETRY_AFTER_SECONDS));
  try {
    return await send(context, code);
  } catch {
    // What the failure was to be shown with has failed as well.
    context.set('errorCode', 'internal');
    return sendJson(context, 'internal');
  }
}
