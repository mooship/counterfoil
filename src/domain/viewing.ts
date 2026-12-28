import { z } from 'zod';
import { ratingSchema } from './rating.ts';
import { reasonsSchema } from './reasons.ts';
import { idSchema, reactionSchema, recordSchema } from './record.ts';
import type { TitleKind } from './title.ts';
import { knownPartOf, viewingDateSchema } from './viewing-date.ts';

const UNDATED_REPEAT_WINDOW_MS = 10 * 60 * 1000;

/** Null for films. Season 0 holds specials. */
export const seasonNumberSchema = z.int().min(0).nullable();

export const viewingSchema = z
  .object({
    seasonNumber: seasonNumberSchema,
    completed: z.boolean(),
    rating: ratingSchema,
    reaction: reactionSchema.nullable(),
    /** Why, for this occasion. Changes, replies and exports from before have none. */
    reasons: reasonsSchema.default([]),
  })
  .and(viewingDateSchema);
type LoggedViewing = z.infer<typeof viewingSchema>;
type Occasion = Pick<LoggedViewing, 'seasonNumber' | 'watchedOn' | 'datePrecision'>;

export const viewingRecordSchema = recordSchema.extend({ stubId: idSchema }).and(viewingSchema);
export type Viewing = z.infer<typeof viewingRecordSchema>;

export function seasonFitsKind(kind: TitleKind, seasonNumber: number | null): boolean {
  return (kind === 'series') === (seasonNumber !== null);
}

/**
 * Finds the viewing that a new one repeats, among the viewings of the same title.
 * Nobody finishes the same thing twice in a day, but `isRewatch` settles any vaguer date.
 */
export function findRepeat<T extends Occasion & { createdAt: Date }>(
  viewing: Occasion & { isRewatch?: boolean | undefined },
  logged: readonly T[],
  now: Date,
): T | null {
  if (viewing.isRewatch && viewing.datePrecision !== 'day') return null;

  const repeated = logged.find(
    (existing) =>
      existing.seasonNumber === viewing.seasonNumber &&
      existing.datePrecision === viewing.datePrecision &&
      knownPartOf(existing) === knownPartOf(viewing) &&
      (viewing.datePrecision !== 'unknown' ||
        now.getTime() - existing.createdAt.getTime() <= UNDATED_REPEAT_WINDOW_MS),
  );
  return repeated ?? null;
}
