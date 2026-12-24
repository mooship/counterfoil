import { z } from 'zod';

export const suggestionOutcomeSchema = z.enum(['open', 'accepted', 'dismissed', 'already_seen']);
export type SuggestionOutcome = z.infer<typeof suggestionOutcomeSchema>;
