import { todayIn } from '#domain/viewing-date.ts';
import type { PageRequest } from './ports/page.ts';
import type { Seasons } from './ports/seasons.ts';

/** What has come since the owner last watched a series. A dropped one is left alone. */
export async function listNewSeasons(
  {
    seasons,
    timeZone,
    now,
  }: { seasons: Pick<Seasons, 'listNew'>; timeZone: string; now: () => Date },
  page: PageRequest,
) {
  const { items, next } = await seasons.listNew({ includeDropped: false }, page);
  const today = todayIn(timeZone, now());
  return {
    next,
    items: items.map(({ title, season }) => ({
      title,
      season,
      /** It premieres later than the owner's today. */
      isDue: season.premieredOn !== null && season.premieredOn > today,
    })),
  };
}
