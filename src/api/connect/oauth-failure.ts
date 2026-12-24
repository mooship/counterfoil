import type { Context } from 'hono';
import { type ErrorCode, errorMessages } from '#application/error.ts';
import { failureStatus } from '../failure.ts';

const oauthCodes: Partial<Record<ErrorCode, string>> = {
  too_large: 'invalid_request',
  too_many_attempts: 'temporarily_unavailable',
};

/** An app at /token or /register understands only the errors of OAuth (RFC 6749, section 5.2). */
export function sendOAuthFailure(context: Context, code: ErrorCode): Response {
  return context.json(
    { error: oauthCodes[code] ?? 'server_error', error_description: errorMessages[code] },
    failureStatus(code),
  );
}
