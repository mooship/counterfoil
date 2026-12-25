import { z } from 'zod';

export const datePrecisionSchema = z.enum(['day', 'month', 'year', 'unknown']);
export type DatePrecision = z.infer<typeof datePrecisionSchema>;

export const viewingDateSchema = z.discriminatedUnion('datePrecision', [
  z.object({ watchedOn: z.iso.date(), datePrecision: datePrecisionSchema.exclude(['unknown']) }),
  z.object({ watchedOn: z.null(), datePrecision: z.literal('unknown') }),
]);
export type ViewingDate = z.infer<typeof viewingDateSchema>;

/** Drops the part of a date that its precision says is not known, so that equal dates compare equal. */
export function knownPartOf(date: Pick<ViewingDate, 'watchedOn' | 'datePrecision'>): string | null {
  if (date.watchedOn === null) return null;
  if (date.datePrecision === 'month') return `${date.watchedOn.slice(0, 7)}-01`;
  if (date.datePrecision === 'year') return `${date.watchedOn.slice(0, 4)}-01-01`;
  return date.watchedOn;
}

export const timeZoneSchema = z.string().refine(
  (timeZone) => {
    // Offsets such as +02:00 are accepted by Intl but ignore daylight saving.
    if (/^[+-]/.test(timeZone)) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone });
      return true;
    } catch {
      return false;
    }
  },
  { error: 'Not a known time zone' },
);
