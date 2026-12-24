import { z } from 'zod';
import { batchOf } from './batch.ts';
import { idSchema } from './record.ts';
import { suggestionReasonSchema } from './suggestion.ts';

const suggestionToRecordSchema = z.strictObject({
  titleId: idSchema,
  reason: suggestionReasonSchema,
  /** Suggests what was turned down or seen, which is otherwise refused with what is known. */
  despiteHistory: z.boolean().default(false),
});

export const recordSuggestionsSchema = z.strictObject({
  suggestions: batchOf(suggestionToRecordSchema),
});
export type RecordSuggestions = z.infer<typeof recordSuggestionsSchema>;
