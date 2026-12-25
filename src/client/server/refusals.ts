import type { ApiError } from '#api/client-type.ts';
import { m } from '../paraglide/messages.js';

/** The server's refusals in the words of this app, which can be translated. */
const refusals = {
  invalid_input: m.refused_invalid_input,
  wrong_origin: m.refused_wrong_origin,
  not_signed_in: m.refused_not_signed_in,
  passkey_refused: m.refused_passkey_refused,
  setup_refused: m.refused_setup_refused,
  last_passkey: m.refused_last_passkey,
  app_refused: m.refused_app_refused,
  consent_expired: m.refused_consent_expired,
  too_many_attempts: m.refused_too_many_attempts,
  scope_needed: m.refused_scope_needed,
  not_found: m.refused_not_found,
  image_failed: m.refused_image_failed,
  key_reused: m.refused_key_reused,
  not_all_saved: m.refused_not_all_saved,
  too_large: m.refused_too_large,
  misconfigured: m.refused_misconfigured,
  internal: m.refused_internal,
  // Why one write was refused. The others are said by the screens that can meet them.
  conflict: m.refused_conflict,
  change_not_found: m.refused_change_not_found,
  already_undone: m.refused_already_undone,
  newer_change: m.refused_newer_change,
  title_not_found: m.refused_title_not_found,
  viewing_not_found: m.refused_viewing_not_found,
  season_needed: m.refused_season_needed,
  season_not_allowed: m.refused_season_not_allowed,
  date_in_future: m.refused_date_in_future,
  title_exists: m.refused_title_exists,
  held_by_another: m.refused_held_by_another,
  record_not_found: m.refused_record_not_found,
  catalogue_failed: m.refused_catalogue_failed,
} satisfies Record<ApiError['code'] | 'not_all_saved', () => string> & Record<string, () => string>;

/** By the code where this app knows it, and as the server said it where it does not. */
export function messageFor({ code, message }: { code?: string; message: string }): string {
  const known = code !== undefined && Object.hasOwn(refusals, code);
  return known ? refusals[code as keyof typeof refusals]() : message;
}
