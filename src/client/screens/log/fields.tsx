import { type ReactNode, useRef } from 'react';
import { MAX_NAME_LENGTH } from '#domain/bounds.ts';
import type { TitleKind } from '#domain/title.ts';
import { Segmented } from '../../components/segmented.tsx';
import { SelectField } from '../../components/select-field.tsx';
import { BlankStub, Stub } from '../../components/stub.tsx';
import { TextField } from '../../components/text-field.tsx';
import { formatDate, formatNumber } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import type { TitleEntry } from '../../server/later-queries.ts';
import { listOfReasons } from '../reason-words.ts';
import { detailsOf, ratingOf, statusLabel } from '../stub-face.ts';
import { nextSeason } from '../title-data.ts';
import * as styles from './log.css.ts';
import {
  type Chosen,
  type DateChoice,
  detailsOfChosen,
  type Missing,
  type Values,
} from './values.ts';
import { VerdictFields } from './verdict-fields.tsx';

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
  const { name, status, rating, colour, isUpToDate } = title;
  return (
    <Stub
      name={name}
      details={detailsOf(title)}
      status={status ? statusLabel(status, isUpToDate) : m.status_none()}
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
  saved,
  set,
  isSeries,
  isNew,
  entry,
  kept,
  today,
  isUnfinished,
  missing,
}: {
  values: Values;
  /** The viewing as it is saved, if it is one that is being corrected. */
  saved: Values;
  set: (change: Partial<Values>) => void;
  isSeries: boolean;
  /** A viewing to be logged, and not one to be corrected. */
  isNew: boolean;
  entry: TitleEntry | undefined;
  /** A date that is only a month or a year, which may stay as it is. */
  kept: TitleEntry['viewings'][number] | undefined;
  today: string | undefined;
  /** It was not finished when it was logged, and may say that it since was. */
  isUnfinished: boolean;
  missing: Missing | undefined;
}) {
  // Brought into view as it appears, as it comes below what was pressed.
  const reveal = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' });
  /** What the date was before every season set it, to go back to. */
  const dateBefore = useRef<DateChoice>(null);
  const isEvery = values.season === 'every';
  // Only from a list that is known, and only with something on it to log.
  const offersEvery =
    isEvery || (isNew && entry?.seasonList === 'known' && entry.unloggedSeasons.length > 0);

  function chooseSeason(season: number | 'every') {
    if (season === 'every') {
      if (!isEvery) dateBefore.current = values.date;
      return set({ season, date: 'unknown' });
    }
    const before = isEvery && values.date === 'unknown' ? dateBefore.current : null;
    set({ season, ...(before && { date: before }) });
  }

  return (
    <>
      {isSeries && (
        <Season
          entry={entry}
          value={values.season}
          offersEvery={offersEvery}
          onChange={chooseSeason}
        />
      )}
      {isEvery && <Whole stub={entry?.stub ?? null} />}
      <VerdictFields value={values} saved={saved} onChange={set} />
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

/** What is given with every season is of the series, and what it has already is shown. */
function Whole({ stub }: { stub: TitleEntry['stub'] }) {
  return (
    <div className={styles.whole}>
      <p>{m.every_whole()}</p>
      {stub && (stub.rating !== null || stub.reaction !== null || stub.reasons.length > 0) && (
        <div className={styles.has}>
          <p className={styles.heading}>{m.every_has()}</p>
          {stub.rating !== null && <p>{ratingOf(stub.rating).label}</p>}
          {stub.reasons.length > 0 && <p>{listOfReasons(stub.reasons)}</p>}
          {stub.reaction !== null && (
            <blockquote className={styles.has}>{stub.reaction}</blockquote>
          )}
        </div>
      )}
    </div>
  );
}

function Season({
  entry,
  value,
  offersEvery,
  onChange,
}: {
  entry: TitleEntry | undefined;
  value: Values['season'];
  offersEvery: boolean;
  onChange: (season: number | 'every') => void;
}) {
  const next = entry ? nextSeason(entry.seasons, entry.viewings) : 1;
  const chosen = typeof value === 'number' ? value : next;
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
        ...(offersEvery ? [{ value: 'every', label: m.season_every() }] : []),
        ...numbers.map((number) => ({
          value: String(number),
          label: m.season_number({ number: formatNumber(number) }),
        })),
        { value: '0', label: m.season_specials() },
      ]}
      value={value === 'every' ? value : String(chosen)}
      onValueChange={(season) => onChange(season === 'every' ? season : Number(season))}
    />
  );
}
