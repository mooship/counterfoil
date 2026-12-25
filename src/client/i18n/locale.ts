import { getLocale } from '../paraglide/runtime.js';

/** The language of the page and of `Intl`. The bundled English is British. */
export function languageTag(): string {
  const locale: string = getLocale();
  return locale === 'en' ? 'en-GB' : locale;
}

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
