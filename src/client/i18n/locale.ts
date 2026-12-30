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

/**
 * Keeps each formatter that is made, as making one takes a hundred times as long as using it, and
 * a long library is full of dates and numbers. Not for this device's own time, whose zone changes.
 */
function kept<Formatter>(make: (tag: string) => Formatter): () => Formatter {
  const made = new Map<string, Formatter>();
  return () => {
    const tag = languageTag();
    const formatter = made.get(tag) ?? make(tag);
    made.set(tag, formatter);
    return formatter;
  };
}

const numbers = kept((tag) => new Intl.NumberFormat(tag));

export const formatNumber = (value: number) => numbers().format(value);

const datesWith = (parts: Intl.DateTimeFormatOptions) =>
  kept((tag) => new Intl.DateTimeFormat(tag, { ...parts, timeZone: 'UTC' }));

const dates = {
  day: datesWith({ day: 'numeric', month: 'long', year: 'numeric' }),
  month: datesWith({ month: 'long', year: 'numeric' }),
  year: datesWith({ year: 'numeric' }),
};

/** A day, as in `2024-03-01`, said no more exactly than it is known. */
export const formatDate = (day: string, precision: keyof typeof dates): string =>
  dates[precision]().format(new Date(`${day}T00:00:00Z`));
