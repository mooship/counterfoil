import { updateStubs } from '#application/update-stubs.ts';
import { updateStubsSchema } from '#domain/update-stubs.ts';
import { REASONS_RULE } from './fields.ts';
import { defineWriteTool, keyField } from './write.ts';

export const updateStubsTool = defineWriteTool({
  name: 'update_stubs',
  title: 'Update stubs',
  description: [
    "Changes the owner's record of up to 25 titles: the status, the overall rating, the reaction, the reasons, the tags or where they watched it. Use it to put a title on the watchlist too, with the status want. Use log_viewings when they watched something.",
    'A field that is left out stays as it is, null clears it, and a value replaces what is there. So send only what the owner asked to change, and read the title with get_stub first if you replace or clear anything: without seen, that is refused.',
    'Ratings and reactions come only from the owner, in their own words. Never guess one, improve one or fill one in.',
    REASONS_RULE,
  ].join('\n'),
  input: updateStubsSchema.extend(keyField),
  fields: {
    stubs: 'One for each title to change.',
    titleId: 'From find_title or another result.',
    seen: 'The stub as you last read it. Needed to replace or clear a rating, a reaction, reasons, tags or a place that is there, so that a newer change by the owner is not lost.',
    id: 'The stubId.',
    version: 'The version that came with it.',
    status: 'Needed if the title has no stub yet.',
    rating: 'The overall rating, from 1 to 10, only as the owner gave it.',
    reaction: "The owner's own words on the title as a whole. They replace what is there.",
    reasons:
      'All the reasons that the title as a whole is to have, only as the owner said them. They replace what is there.',
    whereWatched: 'Such as a cinema or a service, as the owner said it.',
    tags: 'All the tags that the stub is to have, with those it keeps.',
  },
  isDestructive: true,
  write: updateStubs,
  titleIdsIn: ({ stubs }) => stubs.map(({ titleId }) => titleId),
});
