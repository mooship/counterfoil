import { useQuery } from '@tanstack/react-query';
import { MAX_RATING, MIN_RATING } from '#domain/bounds.ts';
import type { Status } from '#domain/status.ts';
import type { TitleKind } from '#domain/title.ts';
import { Button } from '../components/button.tsx';
import { CheckGroup } from '../components/check-group.tsx';
import { Segmented } from '../components/segmented.tsx';
import { SelectField } from '../components/select-field.tsx';
import { Sheet } from '../components/sheet.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { formatNumber } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { type ListedStub, labelsQuery } from '../server/queries.ts';
import { type Filters, tidied } from './filters.ts';
import { statusWords } from './stub-words.ts';
import * as styles from './stubs.css.ts';

const statuses = Object.keys(statusWords) as Status[];
const ratings = Array.from({ length: MAX_RATING - MIN_RATING + 1 }, (_, at) => MIN_RATING + at);

export function FilterSheet({
  open,
  onOpenChange,
  filters,
  onChange,
  loaded,
  count,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  filters: Filters;
  onChange: (filters: Filters) => void;
  loaded: readonly ListedStub[];
  /** How many titles fit, or undefined while that is not known. */
  count: number | undefined;
}) {
  const labels = useQuery({ ...labelsQuery, enabled: open }).data;
  const change = (next: Parameters<typeof tidied>[0]) => onChange(tidied({ ...filters, ...next }));

  /** What the server counts, or else what can be seen on the titles that are here. */
  function namesFor(
    counted: { name: string }[] | undefined,
    seen: (item: ListedStub) => readonly string[],
    chosen: string | undefined,
  ) {
    const names = counted?.map(({ name }) => name) ?? [...new Set(loaded.flatMap(seen))].sort();
    return chosen === undefined || names.includes(chosen) ? names : [chosen, ...names];
  }

  const options = (any: string, names: readonly string[]) => [
    { value: '', label: any },
    ...names.map((name) => ({ value: name, label: name })),
  ];
  const ratingOptions = [
    { value: '', label: m.filter_any() },
    ...ratings.map((rating) => ({ value: String(rating), label: formatNumber(rating) })),
  ];

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={m.filters_title()} closeLabel={m.close()}>
      <CheckGroup
        label={m.filter_status()}
        options={statuses.map((value) => ({ value, label: statusWords[value]() }))}
        value={filters.statuses ?? []}
        onValueChange={(chosen) => change({ statuses: chosen })}
      />
      <Segmented<TitleKind | 'any'>
        label={m.filter_kind()}
        name="kind"
        options={[
          { value: 'any', label: m.filter_any() },
          { value: 'film', label: m.filter_films() },
          { value: 'series', label: m.filter_series() },
        ]}
        value={filters.kind ?? 'any'}
        onValueChange={(kind) => change({ kind: kind === 'any' ? undefined : kind })}
      />
      <div className={styles.pair}>
        <SelectField
          label={m.filter_rating_least()}
          name="minRating"
          options={ratingOptions}
          value={String(filters.minRating ?? '')}
          onValueChange={(chosen) => {
            const minRating = chosen === '' ? undefined : Number(chosen);
            // A range that holds nothing is never what was meant.
            const { maxRating } = filters;
            change({
              minRating,
              maxRating: maxRating && minRating ? Math.max(maxRating, minRating) : maxRating,
            });
          }}
        />
        <SelectField
          label={m.filter_rating_most()}
          name="maxRating"
          options={ratingOptions}
          value={String(filters.maxRating ?? '')}
          onValueChange={(chosen) => {
            const maxRating = chosen === '' ? undefined : Number(chosen);
            const { minRating } = filters;
            change({
              maxRating,
              minRating: minRating && maxRating ? Math.min(minRating, maxRating) : minRating,
            });
          }}
        />
      </div>
      <SelectField
        label={m.filter_genre()}
        name="genre"
        options={options(
          m.filter_any(),
          namesFor(labels?.genres, ({ title }) => title.genres, filters.genre),
        )}
        value={filters.genre ?? ''}
        onValueChange={(genre) => change({ genre: genre || undefined })}
      />
      <SelectField
        label={m.filter_tag()}
        name="tag"
        options={options(
          m.filter_any(),
          namesFor(labels?.tags, ({ stub }) => stub.tags, filters.tag),
        )}
        value={filters.tag ?? ''}
        onValueChange={(tag) => change({ tag: tag || undefined })}
      />
      <p role="status" className={count === 0 ? undefined : visuallyHidden}>
        {count === 0 && m.filters_nothing()}
      </p>
      <div className={styles.sheetActions}>
        <Button onClick={() => onOpenChange(false)}>
          {count === undefined
            ? m.filters_show()
            : count === 0
              ? m.filters_back()
              : m.filters_show_count({ count })}
        </Button>
        <Button kind="quiet" onClick={() => onChange({})}>
          {m.clear_all()}
        </Button>
      </div>
    </Sheet>
  );
}
