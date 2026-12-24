import { z } from 'zod';
import { recordSchema, textSchema } from './record.ts';

export const tasteRuleKindSchema = z.enum(['avoid', 'prefer']);
export type TasteRuleKind = z.infer<typeof tasteRuleKindSchema>;

export const tasteRuleSchema = recordSchema.extend({
  kind: tasteRuleKindSchema,
  text: textSchema(1000),
  active: z.boolean(),
});
export type TasteRule = z.infer<typeof tasteRuleSchema>;
