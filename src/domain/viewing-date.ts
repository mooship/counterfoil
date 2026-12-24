import { z } from 'zod';

export const viewingDateSchema = z.discriminatedUnion('datePrecision', [
  z.object({ watchedOn: z.iso.date(), datePrecision: z.enum(['day', 'month', 'year']) }),
  z.object({ watchedOn: z.null(), datePrecision: z.literal('unknown') }),
]);
export type ViewingDate = z.infer<typeof viewingDateSchema>;

/** Drops the part of a date that its precision says is not known, so that equal dates compare equal. */
export function toPrecision(date: ViewingDate): ViewingDate {
  switch (date.datePrecision) {
    case 'month':
      return { watchedOn: `${date.watchedOn.slice(0, 7)}-01`, datePrecision: 'month' };
    case 'year':
      return { watchedOn: `${date.watchedOn.slice(0, 4)}-01-01`, datePrecision: 'year' };
    default:
      return date;
  }
}

export const timeZoneSchema = z.string().refine(
  (timeZone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone });
      return true;
    } catch {
      return false;
    }
  },
  { error: 'Not a known time zone' },
);

export function todayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function yesterdayIn(timeZone: string, now: Date): string {
  // Counting back on the calendar, because a day is not always 24 hours long.
  const date = new Date(`${todayIn(timeZone, now)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
