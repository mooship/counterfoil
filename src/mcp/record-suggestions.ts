import { recordSuggestions } from '#application/record-suggestions.ts';
import { recordSuggestionsSchema } from '#domain/record-suggestions.ts';
import { defineWriteTool, keyField } from './write.ts';

export const recordSuggestionsTool = defineWriteTool({
  name: 'record_suggestions',
  title: 'Save suggestions',
  description: [
    'Saves up to 25 titles that you suggested to the owner, each with your reason. Call it after you present them, so that they can be answered and are not offered again and again.',
    'It takes a titleId. A match of find_title that has none is put into the library with add_title first.',
    'What the owner has seen or turned down is refused, with what they did. A title that has an open suggestion keeps it as it is.',
    'A suggestion is not an answer. Save what the owner says to it with resolve_suggestions.',
  ].join('\n'),
  input: recordSuggestionsSchema.extend(keyField),
  fields: {
    suggestions: 'One for each title that you suggested.',
    titleId: 'From find_title, check_titles or another result.',
    reason: 'Why you suggested it, in a sentence. Say nothing in it that the owner did not say.',
    despiteHistory: 'True only if the owner wants it although they have seen it or turned it down.',
  },
  isDestructive: false,
  write: recordSuggestions,
  titleIdsIn: ({ suggestions }) => suggestions.map(({ titleId }) => titleId),
});
