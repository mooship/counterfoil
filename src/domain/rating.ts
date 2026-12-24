import { z } from 'zod';
import type { TitleKind } from './title.ts';

export const ratingSchema = z.int().min(1).max(10).nullable();
export type Rating = z.infer<typeof ratingSchema>;

/** Only a film's first viewing speaks for the whole title, and only when nothing else has. */
export function overallRatingAfterViewing(ratings: {
  kind: TitleKind;
  overall: Rating;
  viewing: Rating;
  isFirstViewing: boolean;
}): Rating {
  const speaksForTheTitle = ratings.kind === 'film' && ratings.isFirstViewing;
  return speaksForTheTitle ? (ratings.overall ?? ratings.viewing) : ratings.overall;
}
