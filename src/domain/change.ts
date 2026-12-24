import { z } from 'zod';

export const actorSchema = z.enum(['owner', 'assistant']);
export type Actor = z.infer<typeof actorSchema>;
