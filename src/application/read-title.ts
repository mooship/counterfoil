import { todayIn } from '#domain/viewing-date.ts';
import { creditsOf } from './credits.ts';
import type { Library } from './ports/library.ts';
import type { Seasons } from './ports/seasons.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';

/** All that there is to show of one title. Only a series has seasons to look for. */
export async function readTitle(
  {
    library,
    seasons,
    now,
    ...timeZonePorts
  }: TimeZonePorts & {
    library: Pick<Library, 'findEntries'>;
    seasons: Pick<Seasons, 'findSeasons'>;
    now: () => Date;
  },
  titleId: string,
) {
  const [entry] = await library.findEntries([titleId]);
  if (!entry) return null;
  const [found, timeZone] = await Promise.all([
    entry.title.kind === 'series' ? seasons.findSeasons(titleId) : [],
    readTimeZone(timeZonePorts),
  ]);
  // Seasons come from TVmaze, even to a title whose other facts do not.
  const source = found.length > 0 ? `${entry.title.source}+tvmaze` : entry.title.source;
  const today = todayIn(timeZone, now());
  // As the list of new seasons has it, which leaves a dropped series out.
  const isDropped = entry.stub?.status === 'dropped';
  return {
    ...entry,
    seasons: found.map((season) => ({
      ...season,
      isNew: season.isNew && !isDropped,
      /** It premieres later than the owner's today. */
      isDue: season.premieredOn !== null && season.premieredOn > today,
    })),
    credits: creditsOf({ ...entry.title, source }),
  };
}
