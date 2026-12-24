import type { Context } from 'hono';
import { type ErrorCode, errorMessages } from '#application/error.ts';
import type { Session } from '#application/ports/sign-in-store.ts';

const statuses = {
  invalid_input: 400,
  app_refused: 400,
  not_signed_in: 401,
  wrong_origin: 403,
  passkey_refused: 403,
  setup_refused: 403,
  consent_expired: 403,
  not_found: 404,
  last_passkey: 409,
  too_large: 413,
  too_many_attempts: 429,
  internal: 500,
  misconfigured: 503,
} as const satisfies Record<ErrorCode, number>;

export const failureStatus = <Code extends ErrorCode>(code: Code) => statuses[code];

export type ApiEnvironment = {
  Variables: {
    errorCode?: ErrorCode;
    /** Set on every private route, before it runs. */
    session: Session;
  };
};

/** The only way the API reports a failure, so that every one looks the same and is logged. */
export function failure(context: Context<ApiEnvironment>, code: ErrorCode): Response {
  context.set('errorCode', code);
  return context.json({ error: { code, message: errorMessages[code] } }, statuses[code]);
}
