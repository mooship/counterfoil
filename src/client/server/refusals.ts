import type { ApiError } from '#api/client-type.ts';
import { m } from '../paraglide/messages.js';

/** The server's refusals in the words of this app, which can be translated. */
const refusals = {
  invalid_input: m.refused_invalid_input,
  wrong_origin: m.refused_wrong_origin,
  // The app's own: nothing was sent.
  offline: m.failure_offline,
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
  export_expired: m.refused_export_expired,
  library_changed: m.refused_library_changed,
  import_unknown_file: m.refused_import_unknown_file,
  import_too_new: m.refused_import_too_new,
  import_damaged: m.refused_import_damaged,
  import_too_big: m.refused_import_too_big,
  import_gone: m.refused_import_gone,
  library_not_empty: m.refused_library_not_empty,
  not_all_saved: m.refused_not_all_saved,
  too_large: m.refused_too_large,
  misconfigured: m.refused_misconfigured,
  internal: m.refused_internal,
  // Why one write was refused. The others are said by the screens that can meet them.
  conflict: m.refused_conflict,
  change_not_found: m.refused_change_not_found,
  already_undone: m.refused_already_undone,
  newer_change: m.refused_newer_change,
  rule_not_found: m.refused_rule_not_found,
  too_many_rules: m.refused_too_many_rules,
  not_on_watchlist: m.refused_not_on_watchlist,
  too_many_to_move: m.refused_too_many_to_move,
} satisfies Record<ApiError['code'] | 'not_all_saved', () => string> & Record<string, () => string>;

type Answered = {
  code?: string;
  message: string;
  blockedBy?: object | null;
  current?: readonly { entity: string; record: object }[];
};

/** An undo that no newer change stands in the way of, but a suggestion that is older. */
const isHeldBySuggestion = ({ code, blockedBy, current }: Answered) =>
  code === 'newer_change' &&
  blockedBy === null &&
  !!current?.some(
    ({ entity, record }) =>
      entity === 'suggestion' && 'outcome' in record && record.outcome === 'open',
  );

/** By the code where this app knows it, and as the server said it where it does not. */
export function messageFor(refusal: Answered): string {
  if (isHeldBySuggestion(refusal)) return m.refused_open_suggestion();
  const { code, message } = refusal;
  const known = code !== undefined && Object.hasOwn(refusals, code);
  return known ? refusals[code as keyof typeof refusals]() : message;
}
