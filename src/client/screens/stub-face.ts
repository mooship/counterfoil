import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import type { ListedStub } from '../server/queries.ts';

/* What is printed on a title's stub, the same in the list and on its page. */

export const statuses = {
  want: m.status_want,
  watching: m.status_watching,
  watched: m.status_watched,
  paused: m.status_paused,
  dropped: m.status_dropped,
};

type Printed = Pick<ListedStub['title'], 'kind' | 'year' | 'endYear'>;

export function detailsOf({ kind, year, endYear }: Printed): string {
  if (kind === 'film') return year === null ? m.kind_film() : m.kind_film_year({ year });
  if (year === null) return m.kind_series();
  return endYear === null || endYear === year
    ? m.kind_series_year({ year })
    : m.kind_series_years({ from: year, to: endYear });
}

export function ratingOf(rating: number) {
  const value = formatNumber(rating);
  return { value, outOf: m.rating_out_of(), label: m.rating_label({ rating: value }) };
}
