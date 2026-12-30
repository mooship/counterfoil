import { z } from 'zod';
import { pageFields } from './page.ts';
import { textSchema } from './record.ts';

/** What a catalogue says of a season. Null is what it does not know. */
export const seasonSchema = z.object({
  /** Above zero, because specials are not a season. */
  number: z.int().min(1),
  name: textSchema(200).nullable(),
  episodeCount: z.int().min(1).nullable(),
  /** The first airing anywhere, as a day such as `2004-03-01`, which may be still to come. */
  premieredOn: z.iso.date().nullable(),
});
export type Season = z.infer<typeof seasonSchema>;

/**
 * A day of the owner's own for one season, such as when it can be watched where they are. It is
 * kept apart from the catalogue's, which a refresh or a link to another record may replace.
 */
export const localSeasonDateSchema = z.strictObject({
  season: z.int().min(1),
  date: z.iso.date(),
});

/** Far more than anyone would set, and few enough that a batch of stubs stays small. */
export const MAX_LOCAL_SEASON_DATES = 100;

/** At most one for each season, by season. */
export const localSeasonDatesSchema = z
  .array(localSeasonDateSchema)
  .max(MAX_LOCAL_SEASON_DATES)
  .refine((dates) => new Set(dates.map(({ season }) => season)).size === dates.length, {
    error: 'A season has one local date',
  });
export type LocalSeasonDate = z.infer<typeof localSeasonDateSchema>;

type Dated = Pick<Season, 'premieredOn'> & { localDate?: string | null };

export const localDateOf = (dates: readonly LocalSeasonDate[], number: number): string | null =>
  dates.find(({ season }) => season === number)?.date ?? null;

/**
 * The one rule of which day a season goes by: the owner's, where they gave one, and otherwise
 * the catalogue's. The list of stubs and that of new seasons follow it in SQL.
 */
export const dayOfSeason = ({ premieredOn, localDate }: Dated): string | null =>
  localDate ?? premieredOn;

/** The seasons with the day that each goes by in the place of the catalogue's. */
export const inLocalDays = <Listed extends Pick<Season, 'number' | 'premieredOn'>>(
  seasons: readonly Listed[],
  dates: readonly LocalSeasonDate[],
): Listed[] =>
  seasons.map((season) => ({
    ...season,
    premieredOn: dayOfSeason({ ...season, localDate: localDateOf(dates, season.number) }),
  }));

/** Which page of the new seasons. Sorted by a day, so it is asked for in a body. */
export const listNewSeasonsSchema = z.strictObject(pageFields);

/**
 * The same day in the year before. A season that came after it is new to an owner who does not
 * know when they watched the one before.
 */
export function aYearBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  return date.toISOString().slice(0, 10);
}

/** The day it goes by is later than the day that is today for the owner. */
export function isDue(season: Dated, today: string): boolean {
  const day = dayOfSeason(season);
  return day !== null && day > today;
}
