import { z } from 'zod';
import { batchOf } from './batch.ts';
import { idSchema } from './record.ts';
import { suggestionOutcomeSchema, suggestionReasonSchema } from './suggestion.ts';

const answerSchema = z.strictObject({
  suggestionId: idSchema,
  outcome: suggestionOutcomeSchema.exclude(['open']),
  /** In the owner's words. Left out, no reason is taken to have been given. */
  reason: suggestionReasonSchema.optional(),
  /** Says that the owner has changed their mind, to replace an earlier answer. */
  replace: z.boolean().default(false),
});

export const resolveSuggestionsSchema = z.strictObject({ suggestions: batchOf(answerSchema) });
export type ResolveSuggestions = z.infer<typeof resolveSuggestionsSchema>;
