import { isDue } from '#domain/season.ts';
import { todayIn } from '#domain/viewing-date.ts';
import type { PageRequest } from './ports/page.ts';
import type { Seasons } from './ports/seasons.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';

/**
 * What has come since the owner last watched a series, newest first. A dropped one is left
 * alone unless it is asked for.
 */
export async function listNewSeasons(
  {
    seasons,
    now,
    ...timeZonePorts
  }: TimeZonePorts & { seasons: Pick<Seasons, 'listNew'>; now: () => Date },
  { includeDropped = false, ...page }: PageRequest & { includeDropped?: boolean },
) {
  const [{ items, next }, timeZone] = await Promise.all([
    seasons.listNew({ includeDropped }, page),
    readTimeZone(timeZonePorts),
  ]);
  const today = todayIn(timeZone, now());
  return { next, items: items.map((item) => ({ ...item, isDue: isDue(item.season, today) })) };
}
