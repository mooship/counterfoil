import { z } from 'zod';
import { idSchema, proseSchema, recordSchema } from './record.ts';

export const suggestionOutcomeSchema = z.enum(['open', 'accepted', 'dismissed', 'already_seen']);
export type SuggestionOutcome = z.infer<typeof suggestionOutcomeSchema>;

/** Why something was suggested, or what the owner said to it. Short, as replies hold many. */
export const suggestionReasonSchema = proseSchema(1000);

export const suggestionSchema = recordSchema.extend({
  titleId: idSchema,
  reason: suggestionReasonSchema,
  outcome: suggestionOutcomeSchema,
  outcomeReason: suggestionReasonSchema.nullable(),
});
export type Suggestion = z.infer<typeof suggestionSchema>;
