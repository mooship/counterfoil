import { logViewings } from '#application/log-viewings.ts';
import { logViewingsSchema } from '#domain/log-viewings.ts';
import { defineWriteTool, keyField } from './write.ts';

export const logViewingsTool = defineWriteTool({
  name: 'log_viewings',
  title: 'Log viewings',
  description: [
    'Records that the owner watched films or seasons, up to 25 in one call, with what they said of each. It takes a titleId: find it with find_title first, and ask the owner if more than one title could be meant.',
    'That they are watching, have paused, gave up or finished a series, with no season named, is how it stands and no viewing: use update_stubs. A film they gave up on is a viewing that was not finished: send completed as false, and resultingStatus as dropped.',
    'Leave out what they did not say, such as a date or a season, and never guess it.',
    'A viewing that is there already is not logged twice, and the answer says so. If its rating, reaction or reasons are empty and you send them, that is filled in, which the answer names as filled. One that is there is never replaced, and the answer names it as notSaved: edit_viewing replaces it, if the owner wants that. Logging moves the status: a finished film becomes watched, and a series watching, unless resultingStatus says otherwise. The answer has the status that was replaced as formerStatus.',
    'Then tell the owner what was logged, by the names in the answer.',
  ].join('\n'),
  input: logViewingsSchema.extend(keyField),
  fields: {
    viewings: 'One for each film or season watched, or for each time it was.',
    titleId: 'From find_title or another result.',
    seasonNumber: 'Needed for a series, and left out for a film. Season 0 holds specials.',
    completed:
      'Whether they finished it. If it is left out, a new viewing counts as finished, so send false if they did not finish.',
    watchedOn:
      'The day by the calendar where the owner is, never later than today there. For a month or a year alone, any day in it. Null if they did not say.',
    datePrecision:
      'How much of the date the owner gave. "Last night" is a day, and "in March" is a month. "unknown" goes with no date.',
    rating: 'From 1 to 10, only if the owner gave it. For a season, it is of that season.',
    reaction:
      'What the owner thought, in one short line that adds nothing. Leave it out if they said nothing.',
    reasons: 'Why, as codes the owner named or agreed to. For a season, it is of that season.',
    isRewatch:
      'True only if the owner says that this was another time than one that is logged. It matters only if the day is not known.',
    resultingStatus:
      'How the title stands after this. Send "watched" for a series only if the owner says that they finished it or are caught up.',
  },
  isDestructive: false,
  write: logViewings,
  titleIdsIn: ({ viewings }) => viewings.map(({ titleId }) => titleId),
});
