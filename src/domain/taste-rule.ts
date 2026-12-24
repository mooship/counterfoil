import { z } from 'zod';
import { recordSchema, textSchema } from './record.ts';

export const tasteRuleKindSchema = z.enum(['avoid', 'prefer']);
export type TasteRuleKind = z.infer<typeof tasteRuleKindSchema>;

/** The profile gives every active rule, so that none of the owner's is left out. */
export const MAX_ACTIVE_RULES = 50;

export const tasteRuleSchema = recordSchema.extend({
  kind: tasteRuleKindSchema,
  text: textSchema(300),
  active: z.boolean(),
});
export type TasteRule = z.infer<typeof tasteRuleSchema>;
