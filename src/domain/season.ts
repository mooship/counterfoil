import { z } from 'zod';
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

/** Whether it premieres later than the given day, which is the owner's today. */
export function isDue({ premieredOn }: Pick<Season, 'premieredOn'>, today: string): boolean {
  return premieredOn !== null && premieredOn > today;
}
