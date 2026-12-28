import { z } from 'zod';
import { idSchema } from './record.ts';

export const finishSeasonSchema = z.strictObject({
  titleId: idSchema,
  /**
   * The season that the caller showed as the next one, so that asking again cannot finish the
   * one after it. Specials are not a season.
   */
  seasonNumber: z.int().min(1),
});
export type FinishSeason = z.infer<typeof finishSeasonSchema>;
