import { z } from 'zod';

export const statusSchema = z.enum(['want', 'watching', 'watched', 'paused', 'dropped']);
export type Status = z.infer<typeof statusSchema>;
