import { z } from 'zod';
import { stubSchema } from './stub.ts';
import { suggestionSchema } from './suggestion.ts';
import { tasteRuleSchema } from './taste-rule.ts';
import { titleSchema } from './title.ts';
import { viewingRecordSchema } from './viewing.ts';

/** Any one record of the library, with its kind. */
export const libraryRecordSchema = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('title'), record: titleSchema }),
  z.object({ entity: z.literal('stub'), record: stubSchema }),
  z.object({ entity: z.literal('viewing'), record: viewingRecordSchema }),
  z.object({ entity: z.literal('suggestion'), record: suggestionSchema }),
  z.object({ entity: z.literal('taste_rule'), record: tasteRuleSchema }),
]);
export type LibraryRecord = z.infer<typeof libraryRecordSchema>;
