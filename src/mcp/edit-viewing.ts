import { editViewing } from '#application/edit-viewing.ts';
import { editViewingSchema } from '#domain/edit-viewing.ts';
import { REASONS_RULE } from './fields.ts';
import { defineWriteTool, keyField } from './write.ts';

export const editViewingTool = defineWriteTool({
  name: 'edit_viewing',
  title: 'Edit a viewing',
  description: [
    'Corrects one viewing that is there: its rating, reaction, reasons, date, season or whether it was finished. Use it if the owner says that something of it is wrong, or gives a rating or a reaction for it later. For the rating or reaction of the title as a whole, use update_stubs, and for another time that they watched it, log_viewings.',
    'Read the title with get_stub first, for the viewingId and the stub. A field that is left out stays as it is, null clears it, and a value replaces what is there. So send only what the owner asked to change.',
    'Ratings and reactions come only from the owner, in their own words. Never guess one, improve one or fill one in.',
    REASONS_RULE,
    "The overall rating of a film follows if it is the same as that of its only viewing, and its reasons with it if it has those of the viewing. That of a series does not change. A film that turns out to have been finished becomes watched, and the answer has the status that was replaced as formerStatus. The answer has both, so tell the owner if the title's rating changed too.",
  ].join('\n'),
  // It can replace the owner's words, so it is asked how the title was when it was read.
  input: editViewingSchema.safeExtend({
    ...keyField,
    seen: editViewingSchema.shape.seen.unwrap(),
  }),
  fields: {
    viewingId: 'From get_stub or log_viewings.',
    seen: 'The stub of the title as you last read it.',
    id: 'The stubId.',
    version: 'The version that came with it.',
    seasonNumber: 'For a series only, which always needs one. Season 0 holds specials.',
    completed: 'Whether they finished it.',
    watchedOn:
      'The day by the calendar where the owner is, never later than today there. For a month or a year alone, any day in it. Null if the date is not known after all.',
    datePrecision:
      'Goes with a new date, as how much of it the owner gave. "In March" is a month. "unknown" goes with no date.',
    rating: 'From 1 to 10, only as the owner gave it. For a season, it is of that season.',
    reaction: "The owner's own words on this viewing. They replace what is there.",
    reasons:
      'All the reasons of this viewing, only as the owner said them. They replace what is there.',
  },
  isDestructive: true,
  write: editViewing,
});
