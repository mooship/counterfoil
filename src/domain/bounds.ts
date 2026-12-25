/** Kept apart from the schemas, so that a screen can show them without the schema library. */
export const MIN_RATING = 1;
export const MAX_RATING = 10;
export const MAX_SEARCH_LENGTH = 200;
export const MAX_REACTION_LENGTH = 4000;
export const MAX_NAME_LENGTH = 500;

/** A year that a film or series could have come out in, for one that is typed by hand. */
export const isPossibleYear = (year: number) =>
  Number.isInteger(year) && year >= 1800 && year <= 2099;

/** Of why something was suggested, and of what the owner said to it. */
export const MAX_REASON_LENGTH = 1000;
