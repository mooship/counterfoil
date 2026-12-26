import { m } from '../paraglide/messages.js';
import { messageFor } from '../server/refusals.ts';
import { RequestFailed } from '../sign-in/requests.ts';

/** Why a change of the owner's was refused, in words that are fetched with what can send one. */
const words: Record<string, () => string> = {
  title_not_found: m.refused_title_not_found,
  viewing_not_found: m.refused_viewing_not_found,
  season_needed: m.refused_season_needed,
  season_not_allowed: m.refused_season_not_allowed,
  date_in_future: m.refused_date_in_future,
  title_exists: m.refused_title_exists,
  held_by_another: m.refused_held_by_another,
  record_not_found: m.refused_record_not_found,
  catalogue_failed: m.refused_catalogue_failed,
  already_logged: m.refused_already_logged,
  already_resolved: m.refused_already_resolved,
  suggestion_not_found: m.refused_suggestion_not_found,
  other_library: m.refused_other_library,
};

export function wordsFor(refusal: { code: string; message: string }): string {
  const own = Object.hasOwn(words, refusal.code) ? words[refusal.code] : undefined;
  return own ? own() : messageFor(refusal);
}

/** For what waits for an answer. A refusal is thrown in the words of this app. */
export const changeRefused = (refusal: { code: string; message: string }) =>
  new RequestFailed({ code: refusal.code, message: wordsFor(refusal) });
