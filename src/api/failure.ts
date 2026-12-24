import type { Context } from 'hono';
import { type ErrorCode, errorMessages } from '#application/error.ts';

const statuses = {
  invalid_input: 400,
  not_found: 404,
  too_large: 413,
  internal: 500,
  misconfigured: 503,
} as const satisfies Record<ErrorCode, number>;

export type ApiEnvironment = { Variables: { errorCode?: ErrorCode } };

/** The only way the API reports a failure, so that every one looks the same and is logged. */
export function failure(context: Context<ApiEnvironment>, code: ErrorCode): Response {
  context.set('errorCode', code);
  return context.json({ error: { code, message: errorMessages[code] } }, statuses[code]);
}
