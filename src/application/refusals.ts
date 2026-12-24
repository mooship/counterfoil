import type { RefusalCode } from '#domain/item-reply.ts';
import type { LinkResult } from './link-title.ts';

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
  date_in_future: {
    message: 'This date has not come yet where the owner is.',
    nextStep: 'Check the date with the owner, or leave it out if it is not known.',
  },
  status_needed: {
    message: 'This title has no stub yet, and a stub needs a status.',
    nextStep: 'Send a status too, or log a viewing.',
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
};

export type LinkProblem = Extract<LinkResult, { ok: false }>['problem'];

/** Why a title was not linked to a catalogue record. */
export const linkProblems: Record<LinkProblem, string> = {
  no_title: 'No title in the library has this ID.',
  no_record: 'The catalogue has no film or series with this ID.',
  already_linked: 'This title is linked to another record of this catalogue already.',
  kind_differs: 'One of the two is a film and the other a series.',
  imdb_differs: 'The two have different IMDb IDs, so they are not the same title.',
  held_by_another: 'Another title in the library is this one already.',
  conflict: 'The title has changed, so nothing was written.',
  provider_failed: 'The catalogue did not answer. Try again in a few minutes.',
};
