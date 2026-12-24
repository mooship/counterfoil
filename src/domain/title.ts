import { z } from 'zod';

export const titleKindSchema = z.enum(['film', 'series']);
export type TitleKind = z.infer<typeof titleKindSchema>;
