import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';

/** The language of the page and of `Intl`. The bundled English is British. */
export function languageTag(): string {
  const locale: string = getLocale();
  return locale === 'en' ? 'en-GB' : locale;
}

const formatWith = (options: Intl.DateTimeFormatOptions) => (date: Date) =>
  new Intl.DateTimeFormat(languageTag(), options).format(date);

/** On this device's calendar and clock, like whoever reads it. */
export const formatLocalDate = formatWith({ dateStyle: 'long' });
export const formatDateTime = formatWith({ dateStyle: 'long', timeStyle: 'short' });
export const formatTime = formatWith({ timeStyle: 'short' });

const isToday = (date: Date) => formatLocalDate(date) === formatLocalDate(new Date());

/** The day of something that is over, or that it was today. Goes into a sentence. */
export function formatDay(at: string): string {
  const date = new Date(at);
  return isToday(date) ? m.today() : formatLocalDate(date);
}

/** The same, and the time as well if it was today. Before that the time says little. */
export function formatWhen(at: string): string {
  const date = new Date(at);
  return isToday(date) ? m.today_at({ time: formatTime(date) }) : formatLocalDate(date);
}

/**
 * A name that somebody else chose, to put into a sentence. It is kept apart from the words
 * around it, which a name that runs from right to left would reorder.
 */
export const isolated = (name: string) => `\u2068${name}\u2069`;

export const formatNumber = (value: number) => new Intl.NumberFormat(languageTag()).format(value);

const dateParts = {
  day: { day: 'numeric', month: 'long', year: 'numeric' },
  month: { month: 'long', year: 'numeric' },
  year: { year: 'numeric' },
} as const;

/** A day, as in `2024-03-01`, said no more exactly than it is known. */
export function formatDate(day: string, precision: keyof typeof dateParts): string {
  const options = { ...dateParts[precision], timeZone: 'UTC' };
  return new Intl.DateTimeFormat(languageTag(), options).format(new Date(`${day}T00:00:00Z`));
}
