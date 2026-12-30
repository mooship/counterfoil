import { inLocalDays } from '#domain/season.ts';
import { seasonProgress, statusAfterSeasons } from '#domain/season-progress.ts';
import type { LibraryEntry } from './ports/library.ts';
import type { SeasonListing, Seasons } from './ports/seasons.ts';

export type SeasonListPorts = { seasons: Pick<Seasons, 'findList'> };

type Series = Pick<LibraryEntry, 'title' | 'stub' | 'viewings'>;

const seriesOf = ({ title, stub, viewings }: Series, list: SeasonListing, today: string) => ({
  ...list,
  seasons: inLocalDays(list.seasons, stub?.localSeasonDates ?? []),
  titleEndYear: title.endYear,
  viewings,
  today,
});

/** Where the owner is with a series, from its entry and its list of seasons. */
export function progressOf(entry: Series, list: SeasonListing, today: string, now: Date) {
  const status = entry.stub?.status ?? null;
  return seasonProgress({ ...seriesOf(entry, list, today), status, now });
}

export const statusOf = (entry: Series, list: SeasonListing, today: string) =>
  statusAfterSeasons(seriesOf(entry, list, today));
