import { isDue } from '#domain/season.ts';
import { todayIn } from '#domain/viewing-date.ts';
import type { PageRequest } from './ports/page.ts';
import type { Seasons } from './ports/seasons.ts';

/** Seasons that came after the last one that the owner watched, newest first. */
export async function listNewSeasons(
  {
    seasons,
    timeZone,
    now,
  }: { seasons: Pick<Seasons, 'listNew'>; timeZone: string; now: () => Date },
  { includeDropped, limit, after }: PageRequest & { includeDropped: boolean },
) {
  const { items, next } = await seasons.listNew({ includeDropped }, { limit, after });
  const today = todayIn(timeZone, now());
  return {
    next,
    items: items.map(({ title: { id: titleId, name, year }, season }) => {
      const { number: seasonNumber, name: seasonName, episodeCount, premieredOn } = season;
      return {
        ...{ titleId, name, year, seasonNumber, seasonName, episodeCount, premieredOn },
        isDue: isDue(season, today),
      };
    }),
  };
}
