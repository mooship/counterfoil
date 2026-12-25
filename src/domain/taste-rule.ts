import { z } from 'zod';
import { pageInAddressSchema } from './page.ts';
import { recordSchema, textSchema } from './record.ts';
import { LONGEST_TASTE_RULE } from './taste-rule-length.ts';

export const tasteRuleKindSchema = z.enum(['avoid', 'prefer']);
export type TasteRuleKind = z.infer<typeof tasteRuleKindSchema>;

/** The profile gives every active rule, so that none of the owner's is left out. */
export const MAX_ACTIVE_RULES = 50;

export const tasteRuleSchema = recordSchema.extend({
  kind: tasteRuleKindSchema,
  text: textSchema(LONGEST_TASTE_RULE),
  active: z.boolean(),
});
export type TasteRule = z.infer<typeof tasteRuleSchema>;

/** In an address, where true and false are text. */
export const tasteRulesInAddressSchema = pageInAddressSchema.extend({
  active: z
    .enum(['true', 'false'])
    .default('true')
    .transform((text) => text === 'true'),
});
