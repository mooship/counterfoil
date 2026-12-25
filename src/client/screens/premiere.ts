import { formatDate } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';

/** When a season premiered, or is due to. */
export const premiereOf = (premieredOn: string, isDue: boolean): string =>
  (isDue ? m.season_due : m.season_premiered)({ date: formatDate(premieredOn, 'day') });
