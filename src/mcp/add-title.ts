import { z } from 'zod';
import { addFromCatalogues } from '#application/add-from-catalogues.ts';
import { addTitle } from '#application/add-title.ts';
import { addTitleSchema } from '#domain/add-title.ts';
import { addFromCataloguesSchema } from '#domain/catalogue.ts';
import { statusSchema } from '#domain/status.ts';
import { defineWriteTool, keyField } from './write.ts';

const { kind, isDifferent } = addTitleSchema.shape;

/** An overview is for a catalogue to give, as one from an assistant would be made up. */
const byHandSchema = addTitleSchema.omit({ kind: true, isDifferent: true, overview: true });

const input = z
  .strictObject({
    ...keyField,
    kind,
    records: addFromCataloguesSchema.shape.records.optional(),
    byHand: byHandSchema.optional(),
    status: statusSchema.optional(),
    isDifferent,
  })
  .refine(({ records, byHand }) => (records === undefined) !== (byHand === undefined), {
    path: ['records'],
    error: 'A title comes from the catalogues or is typed by hand',
  });

export const addTitleTool = defineWriteTool({
  name: 'add_title',
  title: 'Add a title',
  description: [
    'Puts a film or series into the library, so that it has a titleId and can be logged, updated or suggested. Without a status this puts it on no list, and says nothing of whether the owner watched it.',
    'For a film they saw, finished or not, or a season they watched, add it without a status and use log_viewings, which takes what they thought of it too. Otherwise send status if the owner said how the title stands (want to watch, watching, paused, given up, or a whole series watched), and never guess one. What they thought of it then goes in update_stubs. A title that the library has keeps its status, which update_stubs changes.',
    'Look with find_title first. If a match there has a titleId, use that and add nothing. If it has none, send its kind and its records here. If it has a titleId and records too, the library has it without its Wikidata record: send them here to fill that in, which adds no second title. If several could be meant, ask the owner which.',
    'Only if no catalogue has it, send byHand with what the owner told you, and leave out what they did not. Send either records or byHand, and never both.',
    'With records it asks Wikidata and TVmaze on the internet for the rest.',
  ].join('\n'),
  input,
  fields: {
    kind: 'Whether it is a film or a series.',
    records: 'The records of one match of find_title, exactly as they came.',
    provider: 'The catalogue.',
    externalId: 'The ID that it has there.',
    byHand: 'A title that no catalogue has, as the owner described it.',
    name: 'What it is called, with nothing added to it.',
    originalName: 'In its original language, if that differs.',
    alternativeNames: 'Other names that it goes by.',
    year: 'Of its release, or of its first season.',
    endYear: 'Of the last season, for a series that is over.',
    runtimeMinutes: 'How long it is.',
    originalLanguage: 'The language it was made in.',
    genres: 'Such as drama.',
    status: 'How the owner said it stands. Leave it out if they did not say.',
    isDifferent:
      'True only if the owner says that it is another title than those with this name in the library.',
  },
  isDestructive: false,
  asksOutside: true,
  write(ports, asked, sender, signal) {
    const { records, byHand, ...rest } = asked;
    if (records) return addFromCatalogues(ports, { ...rest, records }, sender, signal);
    // The schema asks for one of the two.
    const typed = byHandSchema.parse(byHand);
    return addTitle(ports, { ...rest, ...typed, overview: null }, sender);
  },
});
