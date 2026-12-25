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
  const found = entry.title.kind === 'series' ? await seasons.findSeasons(titleId) : [];
  // Seasons come from TVmaze, even to a title whose other facts do not.
  const source = found.length > 0 ? `${entry.title.source}+tvmaze` : entry.title.source;
  return { ...entry, seasons: found, credits: creditsOf({ ...entry.title, source }) };
}
