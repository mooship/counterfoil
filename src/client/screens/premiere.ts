import { formatDate } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';

/** A day that does not break over two lines. */
export const unbrokenDay = (day: string): string =>
  formatDate(day, 'day').replaceAll(' ', '\u00a0');

/** When a season premiered, or is due to. */
export const premiereOf = (premieredOn: string, isDue: boolean): string =>
  (isDue ? m.season_due : m.season_premiered)({ date: unbrokenDay(premieredOn) });
