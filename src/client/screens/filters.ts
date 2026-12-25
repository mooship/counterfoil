import type { StubFilter } from '#domain/stub-filter.ts';
import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { statusWords } from './stub-words.ts';

/** What the sheet narrows the library by. The words that are typed are kept apart. */
export type Filters = Pick<
  StubFilter,
  'statuses' | 'kind' | 'minRating' | 'maxRating' | 'genre' | 'tag'
>;

/** Leaves out what narrows nothing, so that no filter at all is an empty object. */
export function tidied(filters: { [Key in keyof Filters]: Filters[Key] | undefined }): Filters {
  const kept = Object.entries(filters).filter(
    ([, value]) => value !== undefined && !(Array.isArray(value) && value.length === 0),
  );
  return Object.fromEntries(kept) as Filters;
}

function ratingChip(min: number | undefined, max: number | undefined): string {
  if (min !== undefined && max !== undefined) {
    return min === max
      ? m.chip_rating({ rating: formatNumber(min) })
      : m.chip_rating_between({ min: formatNumber(min), max: formatNumber(max) });
  }
  return min !== undefined
    ? m.chip_rating_least({ rating: formatNumber(min) })
    : m.chip_rating_most({ rating: formatNumber(max ?? 0) });
}

/** One chip for each thing that narrows the list, which takes only that away. */
export function chipsOf(filters: Filters, onChange: (filters: Filters) => void) {
  const { statuses: chosen = [], kind, minRating, maxRating, genre, tag } = filters;
  const without = (change: Parameters<typeof tidied>[0]) => () =>
    onChange(tidied({ ...filters, ...change }));
  return [
    ...chosen.map((status) => ({
      key: status,
      label: statusWords[status](),
      onRemove: without({ statuses: chosen.filter((each) => each !== status) }),
    })),
    ...(kind
      ? [
          {
            key: 'kind',
            label: kind === 'film' ? m.filter_films() : m.filter_series(),
            onRemove: without({ kind: undefined }),
          },
        ]
      : []),
    ...(minRating === undefined && maxRating === undefined
      ? []
      : [
          {
            key: 'rating',
            label: ratingChip(minRating, maxRating),
            onRemove: without({ minRating: undefined, maxRating: undefined }),
          },
        ]),
    ...(genre === undefined
      ? []
      : [
          {
            key: 'genre',
            label: m.chip_genre({ name: genre }),
            onRemove: without({ genre: undefined }),
          },
        ]),
    ...(tag === undefined
      ? []
      : [{ key: 'tag', label: m.chip_tag({ name: tag }), onRemove: without({ tag: undefined }) }]),
  ];
}
