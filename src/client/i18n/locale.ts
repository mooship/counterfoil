import { getLocale } from '../paraglide/runtime.js';

/** The language of the page and of `Intl`. The bundled English is British. */
export function languageTag(): string {
  const locale: string = getLocale();
  return locale === 'en' ? 'en-GB' : locale;
}

const formatWith = (options: Intl.DateTimeFormatOptions) => (date: Date) =>
  new Intl.DateTimeFormat(languageTag(), options).format(date);

/** On this device's calendar and clock, like whoever reads it. */
export const formatDate = formatWith({ dateStyle: 'long' });
export const formatDateTime = formatWith({ dateStyle: 'long', timeStyle: 'short' });
export const formatTime = formatWith({ timeStyle: 'short' });

const watchedStyles = {
  day: formatWith({ dateStyle: 'long', timeZone: 'UTC' }),
  month: formatWith({ month: 'long', year: 'numeric', timeZone: 'UTC' }),
  year: formatWith({ year: 'numeric', timeZone: 'UTC' }),
};

/** The day of a viewing, which has no time and so is the same day everywhere. */
export const formatWatchedOn = (watchedOn: string, precision: keyof typeof watchedStyles) =>
  watchedStyles[precision](new Date(`${watchedOn}T00:00:00Z`));

/**
 * A name that somebody else chose, to put into a sentence. It is kept apart from the words
 * around it, which a name that runs from right to left would reorder.
 */
export const isolated = (name: string) => `\u2068${name}\u2069`;

export const formatNumber = (value: number) => new Intl.NumberFormat(languageTag()).format(value);
