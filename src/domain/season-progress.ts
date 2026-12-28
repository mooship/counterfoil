import { isSameReasons } from './reasons.ts';
import type { Season } from './season.ts';
import type { Status } from './status.ts';
import type { Stub } from './stub.ts';
import type { TitleKind } from './title.ts';
import type { Viewing } from './viewing.ts';

/*
 * What the seasons of a series and the viewings of them come to. All of it is worked out and
 * nothing is stored. The list of stubs follows the same rule of being up to date in SQL.
 */

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

/** How long a series is left alone once the provider says that it is over, as that may be wrong. */
export const SEASON_REST_MILLISECONDS = 12 * 7 * DAY_MILLISECONDS;

/** Twice the time between weekly runs, so that one without an answer makes no list old. */
const SEASON_LIST_AGE_MILLISECONDS = 14 * DAY_MILLISECONDS;

type SeasonList = 'known' | 'missing' | 'old';

/** Of the answer of the catalogue for the record that the title is linked to now. */
export type SeasonRefresh = {
  /** When the catalogue last answered, which is not when it was last asked. */
  answeredAt: Date;
  endYear: number | null;
};

type Listed = Pick<Season, 'number' | 'premieredOn'>;
type Watched = Pick<Viewing, 'seasonNumber' | 'completed'>;

type Series = {
  titleEndYear: number | null;
  /** Null if the catalogue never answered for the record that the title is linked to. */
  refresh: SeasonRefresh | null;
  seasons: readonly Listed[];
  viewings: readonly Watched[];
  /** The day where the owner is. */
  today: string;
};

export type SeasonProgressInput = Series & { status: Status | null; now: Date };

/** Specials are not seasons. */
const numbered = (seasons: readonly Listed[]) => seasons.filter(({ number }) => number > 0);

/**
 * The seasons that are out, lowest first. One without a date is out once a later one is, and
 * is otherwise not known to be.
 */
function seasonsOut(seasons: readonly Listed[], today: string): number[] {
  const isPast = ({ premieredOn }: Listed) => premieredOn !== null && premieredOn <= today;
  const last = Math.max(
    0,
    ...numbered(seasons)
      .filter(isPast)
      .map(({ number }) => number),
  );
  return numbered(seasons)
    .filter((season) => isPast(season) || (season.premieredOn === null && season.number < last))
    .map(({ number }) => number)
    .sort((one, other) => one - other);
}

/** The numbers of the seasons of which a viewing was finished. */
function finishedSeasons(viewings: readonly Watched[]): Set<number> {
  return new Set(
    viewings.flatMap(({ seasonNumber, completed }) =>
      completed && seasonNumber !== null && seasonNumber > 0 ? [seasonNumber] : [],
    ),
  );
}

const yearOf = (day: string) => Number(day.slice(0, 4));

const isOverBy = (endYear: number | null | undefined, today: string) =>
  typeof endYear === 'number' && endYear <= yearOf(today);

/** An end year that has come, and no season that is still to come or may be. */
function hasEnded({ titleEndYear, refresh, seasons, today }: Omit<Series, 'viewings'>): boolean {
  const isOver = isOverBy(titleEndYear, today) || isOverBy(refresh?.endYear, today);
  return isOver && seasonsOut(seasons, today).length === numbered(seasons).length;
}

/**
 * A list is old once the weekly run should have had a new answer and has not. A series whose own end
 * year says that it is over is not asked about again, so its list does not get old.
 * An answer that is still to come can only be from an imported file, and proves nothing.
 */
function listStateOf({ titleEndYear, refresh, seasons, today, now }: SeasonProgressInput) {
  if (!refresh || numbered(seasons).length === 0) return 'missing';
  if (isOverBy(titleEndYear, today)) return 'known';
  const rest = isOverBy(refresh.endYear, today) ? SEASON_REST_MILLISECONDS : 0;
  const age = now.getTime() - refresh.answeredAt.getTime();
  const isCurrent = age >= 0 && age <= rest + SEASON_LIST_AGE_MILLISECONDS;
  return isCurrent ? 'known' : 'old';
}

/** What a finished season leaves a series as. */
export function statusAfterSeasons(series: Series): 'watching' | 'watched' {
  const finished = finishedSeasons(series.viewings);
  const isAll = seasonsOut(series.seasons, series.today).every((number) => finished.has(number));
  return isAll && hasEnded(series) ? 'watched' : 'watching';
}

/**
 * Where the owner is with a series. The next season is the one after the highest that was
 * finished, so that one watched again moves nothing, and it is given only from a list that is
 * neither missing nor old.
 */
export function seasonProgress(input: SeasonProgressInput) {
  const { status, seasons, viewings, today } = input;
  const seasonList: SeasonList = listStateOf(input);
  const out = seasonList === 'missing' ? [] : seasonsOut(seasons, today);
  const finished = finishedSeasons(viewings);
  const unloggedSeasons = out.filter((number) => !finished.has(number));
  const highest = Math.max(0, ...finished);
  const [following] = numbered(seasons)
    .map(({ number }) => number)
    .filter((number) => number > highest)
    .sort((one, other) => one - other);
  const isNextOut = following !== undefined && out.includes(following);
  return {
    seasonList,
    nextSeason: seasonList === 'known' && isNextOut ? following : null,
    unloggedSeasons,
    isUpToDate:
      status === 'watching' && out.length > 0 && unloggedSeasons.length === 0 && !hasEnded(input),
  };
}

type Said = Pick<Stub, 'rating' | 'reaction' | 'reasons' | 'ratedAfterSeason'>;

/**
 * The latest season that was finished when the overall rating, reaction or reasons of a stub
 * were last written as something else, so that none is taken to speak of later seasons.
 * Clearing one of them keeps it, and clearing all forgets it.
 */
export function ratedAfterSeason({
  kind,
  before,
  after,
  viewings,
}: {
  kind: TitleKind;
  before: Said | null;
  after: Pick<Stub, 'rating' | 'reaction' | 'reasons'>;
  viewings: readonly Watched[];
}): number | null {
  if (after.rating === null && after.reaction === null && after.reasons.length === 0) return null;
  // Taking one of them away says nothing new, so what the other covers stays as it was.
  const isNewlySaid = (field: 'rating' | 'reaction') =>
    after[field] !== null && after[field] !== before?.[field];
  const hasNewReasons =
    after.reasons.length > 0 && !isSameReasons(after.reasons, before?.reasons ?? []);
  if (before && !hasNewReasons && !isNewlySaid('rating') && !isNewlySaid('reaction')) {
    return before.ratedAfterSeason;
  }
  const highest = Math.max(0, ...finishedSeasons(viewings));
  return kind === 'series' && highest > 0 ? highest : null;
}
