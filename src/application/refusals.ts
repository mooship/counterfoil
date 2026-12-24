import type { RefusalCode } from '#domain/item-reply.ts';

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
    nextStep: 'Undo the newer change first, if that is what the owner wants.',
  },
};
