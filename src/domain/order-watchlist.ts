import { z } from 'zod';
import { idSchema } from './record.ts';
import type { Status } from './status.ts';
import type { Stub } from './stub.ts';
import type { StubFilter } from './stub-filter.ts';

/*
 * The watchlist is in the order of a whole number on each stub, lowest first and then by the
 * ID of the stub. Numbers are far apart, so that a move writes what it moves and no more.
 */

/** As many as one request moves. A longer order is sent in parts, each after the one before. */
const MAX_MOVED = 25;

export const orderWatchlistSchema = z
  .strictObject({
    /** In the order that they are to have. */
    titleIds: z
      .array(idSchema)
      .min(1)
      .max(MAX_MOVED)
      .refine((ids) => new Set(ids).size === ids.length, { error: 'Each title once' }),
    /** The title that they follow. Without it they go to the top. */
    after: idSchema.optional(),
  })
  .refine(({ titleIds, after }) => after === undefined || !titleIds.includes(after), {
    error: 'No title follows itself',
  });
export type OrderWatchlist = z.infer<typeof orderWatchlistSchema>;

/** The distance between titles that are put somewhere, where there is room for it. */
export const WATCHLIST_STEP = 1000;

/** Far above the first title, so that there is room between for more. */
const ABOVE_TOP = 1_000_000_000;

/**
 * The furthest place that the date of a stub gives. A date far ahead would give a number that
 * is too large to count with exactly.
 */
export const MAX_DATED_PLACE = 8_000_000_000_000_000;

/** As far from nought as a file may put a title. Moves past a date's furthest place fit. */
export const MAX_FILED_PLACE = 8_500_000_000_000_000;

/**
 * As many as one move may push down besides what it moves. Each is a stub in the trail of
 * changes, whole, twice over, and the database takes 2 MB at once.
 */
const MAX_PUSHED = 30;

/** A title that joins goes last: the time in microseconds, and its place among those that join with it. */
export const joiningPosition = (at: Date, place: number) => at.getTime() * WATCHLIST_STEP + place;

/** A stub from before places were kept, or from an old file, is where one made then would join. */
export const positionOf = ({
  watchlistPosition,
  createdAt,
}: Pick<Stub, 'watchlistPosition' | 'createdAt'>) =>
  watchlistPosition ?? Math.min(joiningPosition(createdAt, 0), MAX_DATED_PLACE);

/** The place a stub is to have once its status is this: kept, given or taken away. */
export function positionAfter(
  before: Stub | null,
  { status, watchlistPosition }: { status: Status; watchlistPosition: number | null },
  joinsAt: number,
): number | null {
  const wasWanted = before?.status === 'want';
  if (status !== 'want') return wasWanted ? null : watchlistPosition;
  return wasWanted ? watchlistPosition : joinsAt;
}

/** A list of what is only waiting is in the order of the watchlist, unless another is asked for. */
export const isWatchlist = ({ statuses }: Pick<StubFilter, 'statuses'>) =>
  statuses?.length === 1 && statuses[0] === 'want';

export type Placed = { titleId: string; position: number };

/**
 * The new positions of the titles that have to be written, or null if a title is not on the
 * list. Those that are named go between their neighbours. Where there is no room, the ones
 * that follow are pushed down too, as far as is needed, unless that is more than one write
 * can hold.
 */
export function movesFor(
  list: readonly Placed[],
  { titleIds, after }: OrderWatchlist,
): Map<string, number> | 'not_on_watchlist' | 'too_many_to_move' {
  const byId = new Map(list.map((each) => [each.titleId, each]));
  const moved = titleIds.flatMap((id) => byId.get(id) ?? []);
  const rest = list.filter(({ titleId }) => !titleIds.includes(titleId));
  const at = after === undefined ? 0 : rest.findIndex(({ titleId }) => titleId === after) + 1;
  if (moved.length < titleIds.length || (after !== undefined && at === 0)) {
    return 'not_on_watchlist';
  }

  const ordered = [...rest.slice(0, at), ...moved, ...rest.slice(at)];
  if (ordered.every((each, place) => each === list[place])) return new Map();

  const lower = rest[at - 1]?.position;
  // Where nothing follows, something comes before, or the list would be as it was.
  const low = lower ?? (rest[at]?.position ?? 0) - ABOVE_TOP;

  // Where there is no room, those that follow are placed anew too, until there is.
  let pushed = 0;
  while ((rest[at + pushed]?.position ?? Number.POSITIVE_INFINITY) - low <= moved.length + pushed) {
    pushed += 1;
  }
  if (pushed > MAX_PUSHED) return 'too_many_to_move';
  const placed = [...moved, ...rest.slice(at, at + pushed)];
  const upper = rest[at + pushed]?.position;
  const gap = upper === undefined ? Number.POSITIVE_INFINITY : upper - low;
  // Near what follows, and close together where the gap is small: the next to be put after the
  // same title, as each of several batches is, then still finds room.
  const step = Math.min(WATCHLIST_STEP, Math.max(1, Math.floor(gap / (4 * placed.length + 1))));
  const first = upper === undefined ? low + step : upper - step * placed.length;
  return new Map(placed.map(({ titleId }, place) => [titleId, first + place * step]));
}
