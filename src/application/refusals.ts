import type { ItemReply, RefusalCode } from '#domain/item-reply.ts';

/**
 * What each refusal means and what to do next, shared by the API and MCP. Like the
 * messages in `error.ts`, these never repeat what was sent.
 */
export const refusals: Record<RefusalCode, { message: string; nextStep: string }> = {
  title_not_found: {
    message: 'No title in the library has this ID.',
    nextStep: 'Look the title up, or add it, and use the ID that comes back.',
  },
  viewing_not_found: {
    message: 'No viewing in the library has this ID. It may have been deleted already.',
    nextStep: 'Read the title to see the viewings it has.',
  },
  change_not_found: {
    message: 'No change has this ID.',
    nextStep: 'List the recent changes, and use the ID of one of them.',
  },
  season_needed: {
    message: 'This title is a series, and a viewing of a series is of one season.',
    nextStep: 'Send the season number. Season 0 holds specials.',
  },
  season_not_allowed: {
    message: 'This title is a film, and a film has no seasons.',
    nextStep: 'Leave the season out, or check that this is the right title.',
  },
  seasons_missing: {
    message: 'The seasons of this series are not known, so none can be worked out.',
    nextStep:
      'Link the series to a catalogue if it is not, or try later. Until then, log the season by its number.',
  },
  seasons_old: {
    message: 'The list of seasons has not been checked for too long to say which is next.',
    nextStep: 'Try again after the next weekly check, or log the season by its number.',
  },
  not_next_season: {
    message: 'This is not the next season of the series, or it is not out yet.',
    nextStep: 'Read the title to see which season is next.',
  },
  date_in_future: {
    message: 'This date has not come yet where the owner is.',
    nextStep: 'Check the date with the owner, or leave it out if it is not known.',
  },
  status_needed: {
    message: 'This title has no stub yet, and a stub needs a status.',
    nextStep: 'Send a status too, or log a viewing.',
  },
  too_many_season_dates: {
    message: 'This title has as many local season dates as it can take.',
    nextStep: 'Clear one that is no longer needed first.',
  },
  not_on_watchlist: {
    message: 'One of these titles is not on the watchlist, so nothing was moved.',
    nextStep: 'Read the watchlist again, and name only titles that are on it.',
  },
  too_many_to_move: {
    message: 'There is no room left at that place, so nothing was moved.',
    nextStep:
      'Tell the owner that moving it to the top or to the end of the list works, and ask them what to do. Do not put it anywhere they did not ask for.',
  },
  title_exists: {
    message: 'The library has a title of this kind and name already.',
    nextStep: 'Use one of the titles given here. If it is none of them, say that it is different.',
  },
  dismissed_before: {
    message: 'The owner turned this title down when it was suggested before.',
    nextStep:
      'Leave it out, or tell the owner what they said then. To suggest it all the same, send it as a new request with despiteHistory.',
  },
  seen_before: {
    message: 'The owner has seen this title, or at least started it.',
    nextStep:
      'Leave it out, unless it is meant as a rewatch or a return to it. Then send it as a new request with despiteHistory.',
  },
  suggestion_not_found: {
    message: 'No suggestion in the library has this ID. It may have been undone.',
    nextStep: 'Check the title, and use the ID of one of its suggestions.',
  },
  already_resolved: {
    message: 'The owner answered this suggestion otherwise, so the answer was left as it is.',
    nextStep: 'If the owner has changed their mind, send it as a new request with replace.',
  },
  rule_not_found: {
    message: 'No taste rule has this ID.',
    nextStep: 'Read the taste profile for the rules there are, or add this as a new one.',
  },
  too_many_rules: {
    message: 'As many taste rules are active as can be, which is 50.',
    nextStep:
      'Ask the owner which rule no longer holds, deactivate it, and send this as a new request.',
  },
  conflict: {
    message: 'The library has changed, so nothing was written.',
    nextStep:
      'Look at the current records. If the change is still wanted, send it as a new request, with a new idempotency key.',
  },
  already_undone: {
    message: 'This change was undone at some point, and may have been brought back since.',
    nextStep:
      'Read the title to see how it is now. If a change is named here, that one brought it back, and can be undone instead.',
  },
  newer_change: {
    message: 'Something newer depends on this change, so it was not undone.',
    nextStep:
      'Undo the newer change first, or answer the open suggestion that is in the way, if that is what the owner wants.',
  },
  record_not_found: {
    message: 'The catalogue has no film or series of this kind with this ID.',
    nextStep: 'Search again and use the IDs that come back, or add the title by hand.',
  },
  catalogue_failed: {
    message: 'The catalogue did not answer, so nothing was written. Try again in a few minutes.',
    nextStep: 'Send it again later as a new request, or add the title by hand and link it later.',
  },
  held_by_another: {
    message: 'Another title in the library is this record already.',
    nextStep: 'Use the title given here.',
  },
  already_linked: {
    message: 'This title is linked to another record of this catalogue already.',
    nextStep: 'Leave it as it is, or check that this is the right title.',
  },
  kind_differs: {
    message: 'One of the two is a film and the other a series.',
    nextStep: 'Look for a record of the same kind.',
  },
  imdb_differs: {
    message: 'The two have different IMDb IDs, so they are not the same title.',
    nextStep: 'Look for another record.',
  },
};

type Refused = Extract<ItemReply, { ok: false }>;

/** A refusal of an undo where no newer change is in the way, but a suggestion that is older. */
export const isHeldBySuggestion = ({ code, blockedBy, current }: Refused) =>
  code === 'newer_change' &&
  blockedBy === null &&
  current.some((each) => each.entity === 'suggestion' && each.record.outcome === 'open');

/** The words for one refusal, which for most is by its code alone. */
export const wordsOf = (reply: Refused) =>
  isHeldBySuggestion(reply)
    ? {
        message: 'Nothing was undone, because another suggestion of this title is still open.',
        nextStep: 'Answer the open suggestion for this title first, then undo this again.',
      }
    : refusals[reply.code];
