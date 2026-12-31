/*
 * The place of a stub on the watchlist. Apart from order-watchlist.ts, as the app works it out
 * without a connection and does without the schema library there.
 */
import type { Stub } from './stub.ts';

/** The distance between titles that are put somewhere, where there is room for it. */
export const WATCHLIST_STEP = 1000;

/**
 * The furthest place that the date of a stub gives. A date far ahead would give a number that
 * is too large to count with exactly.
 */
export const MAX_DATED_PLACE = 8_000_000_000_000_000;

/** A title that joins goes last: the time in microseconds, and its place among those that join with it. */
export const joiningPosition = (at: Date, place: number) => at.getTime() * WATCHLIST_STEP + place;

/** A stub from before places were kept, or from an old file, is where one made then would join. */
export const positionOf = ({
  watchlistPosition,
  createdAt,
}: Pick<Stub, 'watchlistPosition' | 'createdAt'>) =>
  watchlistPosition ?? Math.min(joiningPosition(createdAt, 0), MAX_DATED_PLACE);
