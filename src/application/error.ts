import type { RefusalCode } from '#domain/item-reply.ts';

/**
 * Every way a request can be refused, shared by the API and MCP. The messages
 * are safe to show, and never repeat what was sent.
 */
export const errorMessages = {
  invalid_input: 'The request is not valid.',
  wrong_origin: 'The request did not come from this app.',
  not_signed_in: 'Sign in to continue.',
  passkey_refused: 'That passkey was not accepted. Please try again.',
  setup_refused: 'Setup is closed, or the token is not right.',
  last_passkey: 'This is the only passkey. Add another before deleting it.',
  app_refused:
    'This app asked in a way that is not allowed. Start again from the app, and if that does not help, ask its maker.',
  consent_expired: 'This page was open for too long, or something about the app has changed.',
  too_many_attempts: 'There have been too many attempts. Wait a minute, then try again.',
  scope_needed: 'The owner has not allowed this app to do this.',
  not_found: 'There is nothing at this address.',
  image_failed: 'The image could not be fetched.',
  key_reused: 'This key came with another request before, so nothing was written.',
  export_expired: 'The export took too long. Start it again.',
  library_changed: 'The library changed while it was copied. Start the export again.',
  import_unknown_file: 'This is not a library file that Counterfoil has exported.',
  import_too_new: 'This file is from a newer version of Counterfoil. Update this one first.',
  import_damaged:
    'This file is incomplete or was edited. Nothing was imported. Export the library again and use the new file.',
  import_too_big: 'This file holds more than can be imported. Nothing was imported.',
  import_gone: 'This import was cancelled or replaced by another. Choose the file again.',
  library_not_empty:
    'There is something in the library, so nothing was imported. A file can only go into an empty one.',
  not_all_saved: 'Not everything was saved.',
  too_large: 'The request is too large.',
  misconfigured:
    'This instance is not configured correctly. Its owner can check the configuration.',
  internal: 'Something went wrong on the server.',
} as const;

export type ErrorCode = keyof typeof errorMessages;

/** Why a request was refused. None of these says anything of what was asked. */
export type LoggedCode = ErrorCode | RefusalCode | 'database_unavailable';

/** What an assistant can do about a request that was refused as a whole. `refusals` has those of one item. */
export const nextSteps = {
  invalid_input:
    'Check each field against what the tool takes, and leave out any that it does not.',
  scope_needed:
    'Do not try again. Tell the owner, who can connect this app again and choose what it may do.',
  key_reused:
    'If this is a new request, send it again with a new key. If not, send exactly what was sent before.',
  internal: 'Try once more. If it fails again, tell the owner that Counterfoil has a problem.',
} as const satisfies Partial<Record<ErrorCode, string>>;
