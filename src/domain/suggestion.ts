import { z } from 'zod';
import { idSchema, proseSchema, recordSchema } from './record.ts';

export const suggestionOutcomeSchema = z.enum(['open', 'accepted', 'dismissed', 'already_seen']);
export type SuggestionOutcome = z.infer<typeof suggestionOutcomeSchema>;

export const suggestionSchema = recordSchema.extend({
  titleId: idSchema,
  reason: proseSchema(4000),
  outcome: suggestionOutcomeSchema,
  outcomeReason: proseSchema(4000).nullable(),
});
export type Suggestion = z.infer<typeof suggestionSchema>;
