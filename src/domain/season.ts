import { z } from 'zod';
import { pageFields } from './page.ts';
import { textSchema } from './record.ts';

/** What a catalogue says of a season. Null is what it does not know. */
export const seasonSchema = z.object({
  /** Above zero, because specials are not a season. */
  number: z.int().min(1),
  name: textSchema(200).nullable(),
  episodeCount: z.int().min(1).nullable(),
  /** A day, as in `2004-03-01`, which may be still to come. */
  premieredOn: z.iso.date().nullable(),
});
export type Season = z.infer<typeof seasonSchema>;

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

/** It premieres later than the day that is today for the owner. */
export const isDue = ({ premieredOn }: Season, today: string): boolean =>
  premieredOn !== null && premieredOn > today;
