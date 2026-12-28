import { todayIn } from '#domain/day.ts';
import { isDue } from '#domain/season.ts';
import { creditsOf } from './credits.ts';
import type { Library } from './ports/library.ts';
import type { Seasons } from './ports/seasons.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';
import { progressOf, type SeasonListPorts } from './series-progress.ts';

const NOT_A_SERIES = {
  seasonList: null,
  nextSeason: null,
  unloggedSeasons: [] as number[],
  isUpToDate: false,
};

/** All that there is to show of one title. Only a series has seasons to look for. */
export async function readTitle(
  {
    library,
    seasons,
    now,
    ...timeZonePorts
  }: TimeZonePorts &
    SeasonListPorts & {
      seasons: Pick<Seasons, 'findSeasons'>;
      library: Pick<Library, 'findEntries'>;
      now: () => Date;
    },
  titleId: string,
) {
  const [entry] = await library.findEntries([titleId]);
  if (!entry) return null;
  const at = now();
  const today = todayIn(await readTimeZone(timeZonePorts), at);
  const isSeries = entry.title.kind === 'series';
  const [found, list] = isSeries
    ? await Promise.all([seasons.findSeasons(titleId, today), seasons.findList(titleId)])
    : [[], null];
  // Seasons come from TVmaze, even to a title whose other facts do not.
  const source = found.length > 0 ? `${entry.title.source}+tvmaze` : entry.title.source;
  // As the list of new seasons has it, which leaves a dropped series out.
  const isDropped = entry.stub?.status === 'dropped';
  return {
    ...entry,
    ...(list ? progressOf(entry, list, today, at) : NOT_A_SERIES),
    seasons: found.map((season) => ({
      ...season,
      isNew: season.isNew && !isDropped,
      isDue: isDue(season, today),
    })),
    credits: creditsOf({ ...entry.title, source }),
  };
}
