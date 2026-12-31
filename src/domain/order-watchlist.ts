import { z } from 'zod';
import type { Change } from './change.ts';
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
 * As many as one move may write besides what it moves. Each is a stub in the trail of
 * changes, whole, twice over, and the database takes 2 MB at once. With the 25 that a request
 * names, one move writes 55 at most.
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

/**
 * Whether a change moved a title that was on the watchlist and stayed: a change of order.
 * Joining or leaving is not one.
 */
export function isReorder(change: Change): boolean {
  if (change.entity !== 'stub') return false;
  const { before, after } = change;
  if (before?.status !== 'want' || after?.status !== 'want') return false;
  return before.watchlistPosition !== after.watchlistPosition;
}

/** A list of what is only waiting is in the order of the watchlist, unless another is asked for. */
export const isWatchlist = ({ statuses }: Pick<StubFilter, 'statuses'>) =>
  statuses?.length === 1 && statuses[0] === 'want';

export type Placed = { titleId: string; position: number };

/**
 * The new positions of the titles that have to be written, or null if a title is not on the
 * list. Those that are named are spread evenly between their neighbours. Where there is no
 * room, the shortest run of titles just below or just above with ample room is spread with
 * them, unless one write cannot hold as many as it takes.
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

  // A run is the titles of `rest` from one index to before another, placed anew with those
  // moved, between the titles on either side of it. Nothing bounds the end of the list.
  const lowOf = (from: number) =>
    rest[from - 1]?.position ?? (rest[from]?.position ?? 0) - ABOVE_TOP;
  const highOf = (to: number) => rest[to]?.position ?? Number.POSITIVE_INFINITY;
  /** The distance that each title of a run would have from the next. */
  const roomOf = ([from, to]: readonly [number, number]) =>
    (highOf(to) - lowOf(from)) / (moved.length + to - from + 1);

  let run: readonly [number, number] = [at, at];
  if (roomOf(run) < 1) {
    // Both ways, because a move to the same place again and again packs only one side of it.
    for (let more = 1; more <= MAX_PUSHED && roomOf(run) < WATCHLIST_STEP; more += 1) {
      for (const [from, to] of [
        [at, at + more],
        [at - more, at],
      ] as const) {
        const isBetter = roomOf(run) < WATCHLIST_STEP && from >= 0 && to <= rest.length;
        if (isBetter && roomOf([from, to]) > roomOf(run)) run = [from, to];
      }
    }
    if (roomOf(run) < 1) return 'too_many_to_move';
  }

  const [from, to] = run;
  const placed = [...rest.slice(from, at), ...moved, ...rest.slice(at, to)];
  const low = lowOf(from);
  const step = highOf(to) === Number.POSITIVE_INFINITY ? WATCHLIST_STEP : Math.floor(roomOf(run));
  return new Map(placed.map(({ titleId }, place) => [titleId, low + step * (place + 1)]));
}
