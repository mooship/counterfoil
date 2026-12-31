import { updateStubs } from '#application/update-stubs.ts';
import { updateStubsSchema } from '#domain/update-stubs.ts';
import { defineWriteTool, keyField } from './write.ts';

export const updateStubsTool = defineWriteTool({
  name: 'update_stubs',
  title: 'Update stubs',
  description: [
    "Changes the owner's record of up to 25 titles: the status, the overall rating, the reaction, the reasons, the tags, where they watched it, or their own local date for a season. A catalogue's date of a season is its first airing anywhere; the local date is when the owner can see it, and decides what is out, still to come or new, of a season that the catalogue lists. For a season it does not list, the date is kept and decides nothing. Set, change or clear it only when the owner asks. Use it to put a title on the watchlist too, with the status want. Use log_viewings for a film they saw, finished or not, or a season they watched, with what they thought of it.",
    'A field that is left out stays as it is, null clears it, and a value replaces what is there. So send only what the owner asked to change, and read the title with get_stub first if you replace or clear anything: without seen, that is refused.',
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
    reaction:
      'What the owner thought of the title as a whole, in one short line that adds nothing. It replaces what is there.',
    reasons:
      'All the reasons that the title as a whole is to have, each named or agreed to by the owner. They replace what is there.',
    whereWatched: 'Such as a cinema or a service, as the owner said it.',
    localSeasonDate:
      "The owner's own date for one season of a series, only when they ask for it. Others keep theirs. Replacing or clearing one needs seen.",
    season: 'The number of the season, from 1.',
    date: 'As YYYY-MM-DD, as the owner gave it, and never worked out or looked up unasked. Null clears it.',
    tags: 'All the tags that the stub is to have, with those it keeps.',
  },
  isDestructive: true,
  write: updateStubs,
  titleIdsIn: ({ stubs }) => stubs.map(({ titleId }) => titleId),
});
