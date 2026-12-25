import { isDue } from '#domain/season.ts';
import { todayIn } from '#domain/viewing-date.ts';
import type { PageRequest } from './ports/page.ts';
import type { Seasons } from './ports/seasons.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';

/** What has come since the owner last watched a series. A dropped one is left alone. */
export async function listNewSeasons(
  {
    seasons,
    now,
    ...timeZonePorts
  }: TimeZonePorts & { seasons: Pick<Seasons, 'listNew'>; now: () => Date },
  page: PageRequest,
) {
  const [{ items, next }, timeZone] = await Promise.all([
    seasons.listNew({ includeDropped: false }, page),
    readTimeZone(timeZonePorts),
  ]);
  const today = todayIn(timeZone, now());
  return { next, items: items.map((item) => ({ ...item, isDue: isDue(item.season, today) })) };
}
