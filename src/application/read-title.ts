import { todayIn } from '#domain/viewing-date.ts';
import { creditsOf } from './credits.ts';
import type { Library } from './ports/library.ts';
import type { Seasons } from './ports/seasons.ts';

/** All that there is to show of one title. Only a series has seasons to look for. */
export async function readTitle(
  {
    library,
    seasons,
    timeZone,
    now,
  }: {
    library: Pick<Library, 'findEntries'>;
    seasons: Pick<Seasons, 'findSeasons'>;
    timeZone: string;
    now: () => Date;
  },
  titleId: string,
) {
  const [entry] = await library.findEntries([titleId]);
  if (!entry) return null;
  const found = entry.title.kind === 'series' ? await seasons.findSeasons(titleId) : [];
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
