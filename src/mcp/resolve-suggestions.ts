import { z } from 'zod';
import { resolveSuggestions } from '#application/resolve-suggestions.ts';
import { batchOf } from '#domain/batch.ts';
import { resolveSuggestionsSchema } from '#domain/resolve-suggestions.ts';
import { defineWriteTool, keyField } from './write.ts';

/**
 * Without `replace`, so that nothing the owner said before is ever lost by this tool. Undoing
 * the earlier answer first does the same, and that tool says that it is destructive.
 */
const answerSchema = resolveSuggestionsSchema.shape.suggestions.element.omit({ replace: true });

export const resolveSuggestionsTool = defineWriteTool({
  name: 'resolve_suggestions',
  title: 'Save answers to suggestions',
  description: [
    'Saves what the owner said to up to 25 suggestions. Send only what the owner answered: silence, or a change of subject, is no answer, and you never answer for them.',
    'Accepting puts the title on the watchlist if it has no stub. Dismissing and already_seen change no stub. If they say when they saw it or what they thought, use log_viewings too.',
    'An answer that is there is not replaced. The suggestionId comes from record_suggestions, check_titles or get_stub.',
  ].join('\n'),
  input: z.strictObject({ ...keyField, suggestions: batchOf(answerSchema) }),
  fields: {
    suggestions: 'One for each suggestion that the owner answered.',
    suggestionId: 'From record_suggestions, check_titles or get_stub.',
    outcome:
      'accepted if they want to watch it, dismissed if they do not, already_seen if they have.',
    reason:
      'Why, as the owner meant it, in one short line that adds nothing. Leave it out if they gave no reason.',
  },
  isDestructive: false,
  write: (ports, { suggestions }, sender) =>
    resolveSuggestions(
      ports,
      { suggestions: suggestions.map((answer) => ({ ...answer, replace: false })) },
      sender,
    ),
});
