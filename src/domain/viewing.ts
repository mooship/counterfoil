import { z } from 'zod';
import type { TitleKind } from './title.ts';
import { toPrecision, type ViewingDate } from './viewing-date.ts';

const UNDATED_REPEAT_WINDOW_MS = 10 * 60 * 1000;

/** Season 0 holds specials. */
export const seasonNumberSchema = z.int().min(0).nullable();

export function seasonFitsKind(kind: TitleKind, seasonNumber: number | null): boolean {
  return (kind === 'series') === (seasonNumber !== null);
}

type LoggedViewing = ViewingDate & { seasonNumber: number | null; createdAt: Date };
type NewViewing = ViewingDate & { seasonNumber: number | null; isRewatch?: boolean | undefined };

/**
 * Finds the viewing that a new one repeats, among the viewings of the same title.
 * Nobody finishes the same thing twice in a day, but `isRewatch` settles any vaguer date.
 */
export function findRepeat<T extends LoggedViewing>(
  viewing: NewViewing,
  logged: readonly T[],
  now: Date,
): T | null {
  if (viewing.isRewatch && viewing.datePrecision !== 'day') return null;

  const { watchedOn, datePrecision } = toPrecision(viewing);
  const repeated = logged.find(
    (existing) =>
      existing.seasonNumber === viewing.seasonNumber &&
      existing.datePrecision === datePrecision &&
      existing.watchedOn === watchedOn &&
      (datePrecision !== 'unknown' ||
        now.getTime() - existing.createdAt.getTime() <= UNDATED_REPEAT_WINDOW_MS),
  );
  return repeated ?? null;
}
