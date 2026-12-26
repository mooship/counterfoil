import type { Rating } from './rating.ts';
import type { TitleKind } from './title.ts';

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
