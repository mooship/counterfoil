import { errorMessages, nextSteps } from '#application/error.ts';
import { isHeldBySuggestion, refusals, wordsOf } from '#application/refusals.ts';
import type { ItemReply, RefusalCode } from '#domain/item-reply.ts';

/** Why a call can be refused as a whole. Each has words for what it means and what to do next. */
export type Refusal = keyof typeof nextSteps | RefusalCode;

/**
 * What an assistant is to do where that is not what the owner does in the app. It names the
 * tools, and whatever only the owner can know is asked of them and never tried again with a
 * guess.
 */
const nextStepsHere: Partial<Record<Refusal, string>> = {
  internal:
    'Send exactly the same once more, with the same key if it has one, so that nothing is written twice. If it fails again, tell the owner that Counterfoil has a problem.',
  title_not_found:
    'Look the title up with find_title, and use the titleId that comes back. If it has none, the library does not have it, and add_title puts it there.',
  viewing_not_found: 'Read the title with get_stub to see the viewings it has.',
  change_not_found: 'Call list_changes, and use the ID of one of them.',
  suggestion_not_found: 'Read the title with get_stub, and use the ID of one of its suggestions.',
  season_needed:
    'Ask the owner which season it was, unless they said, and send it as a new request. Season 0 holds specials.',
  season_not_allowed:
    'Check that this is the title that the owner means. If it is, leave the season out in a new request.',
  date_in_future:
    'Ask the owner for the date, or leave it out if they do not know it, and send it as a new request.',
  status_needed:
    'Send a status too if the owner said how it stands, and ask the owner if they did not. For a film they saw or a season they watched, use log_viewings.',
  too_many_season_dates:
    'Tell the owner that the series has as many local season dates as it can take, and ask which one to clear.',
  not_on_watchlist:
    'Read the watchlist with search_library and the status want. If a title is missing from it, tell the owner, and put it there only if they ask.',
  title_exists:
    'Use the titleId of a title given here if it is the one that is meant. If that is not certain, ask the owner. Send isDifferent in a new request only if it is another one. No status was set or changed: if the owner gave one, see with get_stub how the title stands, tell them if it differs, and set it with update_stubs. A stub here is of the title before it.',
  dismissed_before:
    'Leave it out, or tell the owner what they said then. Send it as a new request with despiteHistory only if the owner wants it all the same.',
  seen_before:
    'Leave it out. Send it as a new request with despiteHistory only if the owner asked for something to watch again or to go back to.',
  already_resolved:
    'Leave it as it is. Only if the owner says that they have changed their mind, undo the earlier answer with undo_change, and then send the new one.',
  rule_not_found:
    'Read the rules there are with get_taste_profile. If the one that is meant is not there, tell the owner, and do not add it again unasked.',
  too_many_rules:
    'Ask the owner which rule no longer holds. Deactivate that one, and send this as a new request.',
  conflict:
    'It is not as you last read it, or you did not send how you read it, which is needed to replace or clear something. Read it as it is now. If it says something that the owner may not know of, ask the owner what they want. Only then send it as a new request, with a new key, and with seen as you read it if the tool takes it.',
  already_undone:
    'Read the title with get_stub to see how it is now, and tell the owner. If a change is named here, that one brought it back, and can be undone instead if the owner wants that.',
  newer_change:
    'Tell the owner what is in the way. Undo the newer change that is named here first, or answer the open suggestion, only if the owner wants that.',
  record_not_found: 'Search again with find_title, and send the records of a match as they are.',
  catalogue_failed:
    'Tell the owner. Send it again in a few minutes as a new request, or add the title by hand if the owner does not want to wait.',
  held_by_another:
    'Use the titleId of the title given here. No status was set or changed: if the owner gave one, tell them how the title stands if that differs, and set it with update_stubs.',
};

/** What went wrong, where the words of the app would say something that may not be so here. */
const messagesHere: Partial<Record<Refusal, string>> = {
  // Refused too when the assistant did not say what it had read, and then nothing has changed.
  conflict: 'Nothing was written.',
};

export function wordsFor(code: Refusal): { message: string; nextStep: string } {
  const { message, nextStep } =
    code in nextSteps
      ? {
          message: errorMessages[code as keyof typeof nextSteps],
          nextStep: nextSteps[code as keyof typeof nextSteps],
        }
      : refusals[code as RefusalCode];
  return {
    message: messagesHere[code] ?? message,
    nextStep: nextStepsHere[code] ?? nextStep,
  };
}

/** As `wordsFor`, for a refusal whose words depend on more than its code. */
export function wordsForReply(reply: Extract<ItemReply, { ok: false }>) {
  if (!isHeldBySuggestion(reply)) return wordsFor(reply.code);
  return {
    message: wordsOf(reply).message,
    nextStep:
      'Tell the owner to answer the open suggestion for this title first. Use resolve_suggestions only with the answer that they give, then undo this again.',
  };
}
