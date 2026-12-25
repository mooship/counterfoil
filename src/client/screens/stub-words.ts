import type { Status } from '#domain/status.ts';
import { stubColourFor } from '#domain/stub-colour.ts';
import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import type { ListedStub } from '../server/queries.ts';

export const statusWords: Record<Status, () => string> = {
  want: m.status_want,
  watching: m.status_watching,
  watched: m.status_watched,
  paused: m.status_paused,
  dropped: m.status_dropped,
};

function detailsOf({ kind, year, endYear }: ListedStub['title']): string {
  if (kind === 'film') return year === null ? m.kind_film() : m.kind_film_year({ year });
  if (year === null) return m.kind_series();
  return endYear === null || endYear === year
    ? m.kind_series_year({ year })
    : m.kind_series_years({ from: year, to: endYear });
}

/** What is printed on a stub, whole or seen edge on. */
export function wordsOf({ title, stub }: ListedStub) {
  return {
    name: title.name,
    details: detailsOf(title),
    status: statusWords[stub.status](),
    rating:
      stub.rating === null
        ? undefined
        : {
            value: formatNumber(stub.rating),
            outOf: m.rating_out_of(),
            label: m.rating_label({ rating: formatNumber(stub.rating) }),
          },
    colour: stub.colour ?? stubColourFor(title.id),
  };
}
