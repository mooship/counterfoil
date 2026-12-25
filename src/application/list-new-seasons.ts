import { isDue } from '#domain/season.ts';
import { todayIn } from '#domain/viewing-date.ts';
import type { PageRequest } from './ports/page.ts';
import type { Seasons } from './ports/seasons.ts';

/**
 * What has come since the owner last watched a series, newest first. A dropped one is left
 * alone unless it is asked for.
 */
export async function listNewSeasons(
  {
    seasons,
    timeZone,
    now,
  }: { seasons: Pick<Seasons, 'listNew'>; timeZone: string; now: () => Date },
  { includeDropped = false, ...page }: PageRequest & { includeDropped?: boolean },
) {
  const { items, next } = await seasons.listNew({ includeDropped }, page);
  const today = todayIn(timeZone, now());
  return {
    next,
    items: items.map(({ title, season }) => ({ title, season, isDue: isDue(season, today) })),
  };
}
