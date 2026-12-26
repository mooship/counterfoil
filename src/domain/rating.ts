import { z } from 'zod';

export const ratingSchema = z.int().min(1).max(10).nullable();
export type Rating = z.infer<typeof ratingSchema>;
