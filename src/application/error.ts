/**
 * Every way a request can be refused, shared by the API and MCP. The messages
 * are safe to show, and never repeat what was sent.
 */
export const errorMessages = {
  invalid_input: 'The request is not valid.',
  not_found: 'There is nothing at this address.',
  too_large: 'The request is too large.',
  misconfigured:
    'This instance is not configured correctly. Its owner can check the configuration.',
  internal: 'Something went wrong on the server.',
} as const;

export type ErrorCode = keyof typeof errorMessages;
