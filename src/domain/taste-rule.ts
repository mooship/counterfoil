import { z } from 'zod';

export const tasteRuleKindSchema = z.enum(['avoid', 'prefer']);
export type TasteRuleKind = z.infer<typeof tasteRuleKindSchema>;
