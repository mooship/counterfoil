import { z } from 'zod';
import { idSchema, recordSchema, textSchema } from './record.ts';

export const suggestionOutcomeSchema = z.enum(['open', 'accepted', 'dismissed', 'already_seen']);
export type SuggestionOutcome = z.infer<typeof suggestionOutcomeSchema>;

export const suggestionSchema = recordSchema.extend({
  titleId: idSchema,
  reason: textSchema(4000),
  outcome: suggestionOutcomeSchema,
  outcomeReason: textSchema(4000).nullable(),
});
export type Suggestion = z.infer<typeof suggestionSchema>;
