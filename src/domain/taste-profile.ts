import { MAX_ACTIVE_RULES } from './taste-rule.ts';

/** A stub rated this or higher is at the liked end of the scale. */
export const MIN_LIKED_RATING = 8;
/** A stub rated this or lower is at the disliked end. */
export const MAX_DISLIKED_RATING = 4;

/** The most of each list that a profile holds. The counts say how many there are. */
export const PROFILE_LIMITS = {
  liked: 8,
  disliked: 8,
  dropped: 8,
  recentViewings: 8,
  // More than may be active, as rules added at the same moment can pass the limit.
  rules: 2 * MAX_ACTIVE_RULES,
  dismissals: 8,
} as const;

/** A longer reaction or reason in the profile is cut here, and the title has all of it. */
export const PROFILE_TEXT_LIMIT = 150;
/** The same for a list of titles or changes, which is asked for when more is wanted. */
export const LIST_TEXT_LIMIT = 300;
