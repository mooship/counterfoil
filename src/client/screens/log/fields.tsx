import { type ReactNode, useRef } from 'react';
import { MAX_NAME_LENGTH, MAX_REACTION_LENGTH } from '#domain/bounds.ts';
import type { TitleKind } from '#domain/title.ts';
import { Button } from '../../components/button.tsx';
import { RatingInput } from '../../components/rating-input.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { SelectField } from '../../components/select-field.tsx';
import { BlankStub, Stub } from '../../components/stub.tsx';
import { TextArea } from '../../components/text-area.tsx';
import { TextField } from '../../components/text-field.tsx';
import { formatDate, formatNumber } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import type { TitleEntry } from '../../server/queries.ts';
import { detailsOf, ratingOf, statuses } from '../stub-face.ts';
import { nextSeason } from '../title-data.ts';
import * as styles from './log.css.ts';
import {
  type Chosen,
  type DateChoice,
  detailsOfChosen,
  type Missing,
  type Values,
} from './values.ts';

/** The title that the form is about: its stub if it has one, and a blank one until then. */
export function Ticket({ title }: { title: Exclude<Chosen, { source: 'hand' }> }) {
  if (title.source === 'catalogue') {
    return (
      <BlankStub>
        <h3 className={styles.blankName}>{title.match.name}</h3>
        <p className={styles.details}>{detailsOfChosen(title)}</p>
      </BlankStub>
    );
  }
  const { name, status, rating, colour } = title;
  return (
    <Stub
      name={name}
      details={detailsOf(title)}
      status={status ? statuses[status]() : m.status_none()}
      rating={rating ? ratingOf(rating) : undefined}
      colour={colour}
      torn={status === 'watched'}
      headingLevel={3}
    />
  );
}

export function ByHand({
  title,
  missing,
  onChange,
}: {
  title: Extract<Chosen, { source: 'hand' }>;
  missing: Missing | undefined;
  onChange: (title: Chosen) => void;
}): ReactNode {
  return (
    <>
      <TextField
        label={m.name_field()}
        name="name"
        autoComplete="off"
        maxLength={MAX_NAME_LENGTH}
        value={title.name}
        onValueChange={(name) => onChange({ ...title, name })}
        error={missing === 'name' ? m.name_missing() : undefined}
      />
      <Segmented<TitleKind>
        label={m.kind_field()}
        name="kind"
        options={[
          { value: 'film', label: m.kind_film() },
          { value: 'series', label: m.kind_series() },
        ]}
        value={title.kind}
        onValueChange={(kind) => onChange({ ...title, kind })}
      />
      <TextField
        label={m.year_field()}
        name="year"
        autoComplete="off"
        inputMode="numeric"
        maxLength={4}
        value={title.year}
        onValueChange={(year) => onChange({ ...title, year })}
        error={missing === 'year' ? m.year_wrong() : undefined}
      />
    </>
  );
}

/** What is said of a viewing: everything after the title, none of it needed. */
export function ViewingFields({
  values,
  set,
  isSeries,
  entry,
  kept,
  today,
  isUnfinished,
  missing,
}: {
  values: Values;
  set: (change: Partial<Values>) => void;
  isSeries: boolean;
  entry: TitleEntry | undefined;
  /** A date that is only a month or a year, which may stay as it is. */
  kept: TitleEntry['viewings'][number] | undefined;
  today: string | undefined;
  /** It was not finished when it was logged, and may say that it since was. */
  isUnfinished: boolean;
  missing: Missing | undefined;
}) {
  const rating = useRef<HTMLDivElement>(null);
  // Brought into view as it appears, as it comes below what was pressed.
  const reveal = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' });

  return (
    <>
      {isSeries && (
        <Season entry={entry} value={values.season} onChange={(season) => set({ season })} />
      )}
      <div ref={rating} className={styles.rating}>
        <RatingInput
          label={m.rating_field()}
          name="rating"
          value={values.rating}
          onValueChange={(rating) => set({ rating })}
        />
        {values.rating !== null && (
          <div className={styles.clear}>
            <Button
              kind="quiet"
              onClick={() => {
                // The button goes, so the ratings take the focus.
                rating.current?.querySelector('input')?.focus();
                set({ rating: null });
              }}
            >
              {m.no_rating()}
            </Button>
          </div>
        )}
      </div>
      <TextArea
        label={m.reaction_field()}
        name="reaction"
        maxLength={MAX_REACTION_LENGTH}
        value={values.reaction}
        onValueChange={(reaction) => set({ reaction })}
      />
      <div className={styles.date}>
        <Segmented<DateChoice>
          label={m.date_field()}
          name="date"
          options={[
            ...(kept
              ? [
                  {
                    value: 'kept' as const,
                    label: formatDate(kept.watchedOn ?? '', kept.datePrecision as 'month'),
                  },
                ]
              : []),
            { value: 'today', label: m.date_today() },
            { value: 'yesterday', label: m.date_yesterday() },
            { value: 'pick', label: m.date_pick() },
            { value: 'unknown', label: m.date_forgotten() },
          ]}
          value={values.date}
          onValueChange={(date) => set({ date })}
        />
      </div>
      {values.date === 'pick' && (
        <div ref={reveal}>
          <TextField
            label={m.date_picked()}
            name="picked"
            type="date"
            {...(today && { max: today })}
            value={values.picked}
            onValueChange={(picked) => set({ picked })}
            error={missing === 'date' ? m.date_missing() : undefined}
          />
        </div>
      )}
      {isUnfinished && (
        <label className={styles.check}>
          <input
            type="checkbox"
            className={styles.checkBox}
            checked={values.finished}
            onChange={(event) => set({ finished: event.currentTarget.checked })}
          />
          {m.finished_field()}
        </label>
      )}
    </>
  );
}

function Season({
  entry,
  value,
  onChange,
}: {
  entry: TitleEntry | undefined;
  value: number | null;
  onChange: (season: number) => void;
}) {
  const chosen = value ?? (entry ? nextSeason(entry.seasons, entry.viewings) : 1);
  const known = [
    ...(entry?.seasons.map(({ number }) => number) ?? []),
    ...(entry?.viewings.flatMap(({ seasonNumber }) => seasonNumber ?? []) ?? []),
  ].filter((number) => number > 0);
  // With none known, more than most series have.
  const numbers = entry?.seasons.length
    ? [...new Set([...known, chosen])].filter((number) => number > 0).sort((a, b) => a - b)
    : Array.from({ length: Math.max(30, chosen) }, (_, at) => at + 1);

  return (
    <SelectField
      label={m.season_field()}
      name="season"
      options={[
        ...numbers.map((number) => ({
          value: String(number),
          label: m.season_number({ number: formatNumber(number) }),
        })),
        { value: '0', label: m.season_specials() },
      ]}
      value={String(chosen)}
      onValueChange={(season) => onChange(Number(season))}
    />
  );
}

/** Asked in the sheet itself, in place of the button that saves. */
export function Question({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would be a form control in a form.
    <div
      role="group"
      aria-labelledby="unsaved"
      className={styles.question}
      ref={(group) => group?.querySelector('button')?.focus()}
    >
      <p id="unsaved">{m.unsaved_question()}</p>
      <div className={styles.choices}>
        <Button kind="quiet" onClick={onKeep}>
          {m.keep_editing()}
        </Button>
        <Button kind="danger" onClick={onDiscard}>
          {m.discard()}
        </Button>
      </div>
    </div>
  );
}
