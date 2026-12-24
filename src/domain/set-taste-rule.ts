import { z } from 'zod';
import { tasteRuleSchema } from './taste-rule.ts';

const { id, kind, text, active } = tasteRuleSchema.shape;

/** Without an ID this adds a rule, and with one it changes what is given of that rule. */
export const setTasteRuleSchema = z
  .strictObject({
    id: id.optional(),
    /** The rule as the caller last saw it, to be told if there is something newer. */
    seen: z.strictObject({ kind, text, active }).optional(),
    kind: kind.optional(),
    text: text.optional(),
    active: active.optional(),
  })
  .refine((rule) => rule.id !== undefined || (rule.kind !== undefined && rule.text !== undefined), {
    error: 'A new rule needs a kind and text',
  })
  .refine(
    ({ id: ofRule, seen: _seen, ...fields }) =>
      ofRule === undefined || Object.values(fields).some((value) => value !== undefined),
    { error: 'There is nothing to change' },
  )
  .refine((rule) => rule.id !== undefined || rule.seen === undefined, {
    error: 'A new rule has not been seen',
  });
export type SetTasteRule = z.infer<typeof setTasteRuleSchema>;
