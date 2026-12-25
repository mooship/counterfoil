import { creditsOf } from './credits.ts';
import type { Library } from './ports/library.ts';
import type { Seasons } from './ports/seasons.ts';

/** All that there is to show of one title. Only a series has seasons to look for. */
export async function readTitle(
  {
    library,
    seasons,
  }: { library: Pick<Library, 'findEntries'>; seasons: Pick<Seasons, 'findSeasons'> },
  titleId: string,
) {
  const [entry] = await library.findEntries([titleId]);
  if (!entry) return null;
  return {
    ...entry,
    seasons: entry.title.kind === 'series' ? await seasons.findSeasons(titleId) : [],
    credits: creditsOf(entry.title),
  };
}
