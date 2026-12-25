import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { MAX_NAME_LENGTH, MAX_REACTION_LENGTH } from '#domain/bounds.ts';
import type { Status } from '#domain/status.ts';
import { type StubColour, stubColourFor } from '#domain/stub-colour.ts';
import type { TitleKind } from '#domain/title.ts';
import { Button } from '../../components/button.tsx';
import { RatingInput } from '../../components/rating-input.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { SelectField } from '../../components/select-field.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { BlankStub, Stub } from '../../components/stub.tsx';
import { TextArea } from '../../components/text-area.tsx';
import { TextField } from '../../components/text-field.tsx';
import { useSaved } from '../../frame/saved.tsx';
import { formatDate, formatNumber } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import { type CatalogueMatch, type TitleEntry, titleQuery } from '../../server/queries.ts';
import { refusalOf, useWrite } from '../../server/write.ts';
import { RequestFailed } from '../../sign-in/requests.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Problem, Waiting } from '../../states/states.tsx';
import { detailsOf, ratingOf, statuses } from '../stub-face.ts';
import { nextSeason } from '../title-data.ts';
import { dayBefore, dayOf } from './dates.ts';
import * as styles from './log.css.ts';
import { TitleSearch } from './title-search.tsx';
import { useGuard } from './use-guard.ts';

/** Why a write of this form was refused, in words that are fetched with it. */
const words: Record<string, () => string> = {
  title_not_found: m.refused_title_not_found,
  viewing_not_found: m.refused_viewing_not_found,
  season_needed: m.refused_season_needed,
  season_not_allowed: m.refused_season_not_allowed,
  date_in_future: m.refused_date_in_future,
  title_exists: m.refused_title_exists,
  held_by_another: m.refused_held_by_another,
  record_not_found: m.refused_record_not_found,
  catalogue_failed: m.refused_catalogue_failed,
};

function refused(error: unknown) {
  const { code } = error as { code: string };
  const own = Object.hasOwn(words, code) ? words[code] : undefined;
  return own ? new RequestFailed({ code, message: own() }) : refusalOf(error);
}

/** What the form was opened for. Each opening has a number of its own, and starts afresh. */
export type LogRequest = { number: number } & (
  | { mode: 'add' }
  | { mode: 'log'; titleId: string }
  | { mode: 'edit'; titleId: string; viewingId: string }
);

/** What became of it, for the screen that the form was opened on. */
export type Logged = {
  what: 'logged' | 'wanted' | 'edited' | 'deleted';
  titleId: string;
  name: string;
  details: string;
  status: Status;
  rating: number | null;
  colour: StubColour;
  wasWatched: boolean;
};

type SheetState = { open: boolean; onOpenChange: (open: boolean) => void };

type Props = {
  sheet: SheetState;
  onSaved?: ((logged: Logged) => void) | undefined;
  returnFocus?: (() => HTMLElement | null) | undefined;
};

/** The one form for adding a title, logging a viewing and correcting one. */
export function LogSheet({ request, ...props }: Props & { request: LogRequest | undefined }) {
  return request ? <Opened key={request.number} request={request} {...props} /> : null;
}

/** A title that is known already is read first, as the form starts from what is there. */
function Opened({ request, ...props }: Props & { request: LogRequest }) {
  const titleId = request.mode === 'add' ? '' : request.titleId;
  const entry = useQuery({ ...titleQuery(titleId), enabled: props.sheet.open && titleId !== '' });

  if (request.mode !== 'add' && !entry.data) {
    return (
      <Sheet {...props.sheet} title={headingOf(request)} closeLabel={m.close()}>
        {entry.error ? (
          <Problem
            message={entry.error.message}
            action={m.try_again()}
            onAction={() => entry.refetch()}
          />
        ) : (
          <Waiting />
        )}
      </Sheet>
    );
  }
  return <Form request={request} start={entry.data} {...props} />;
}

const headingOf = ({ mode }: LogRequest) =>
  ({ add: m.add_heading, log: m.log_heading, edit: m.edit_heading })[mode]();

type Chosen =
  | {
      source: 'library';
      titleId: string;
      kind: TitleKind;
      name: string;
      year: number | null;
      endYear: number | null;
      /** As it was when it was chosen, so that saving tears nothing behind a closing sheet. */
      status: Status | null;
      rating: number | null;
      colour: StubColour;
    }
  | { source: 'catalogue'; match: CatalogueMatch }
  | { source: 'hand'; kind: TitleKind; name: string; year: string };

type DateChoice = 'today' | 'yesterday' | 'pick' | 'unknown' | 'kept';

type Values = {
  watched: 'yes' | 'no';
  /** Null for the one that is chosen beforehand. */
  season: number | null;
  rating: number | null;
  reaction: string;
  date: DateChoice;
  picked: string;
  finished: boolean;
};

const blank: Values = {
  watched: 'yes',
  season: null,
  rating: null,
  reaction: '',
  date: 'today',
  picked: '',
  finished: true,
};

function libraryTitle({
  title,
  stub,
}: {
  title: Pick<TitleEntry['title'], 'id' | 'kind' | 'name' | 'year' | 'endYear'>;
  stub: TitleEntry['stub'];
}): Chosen {
  const { id, kind, name, year, endYear } = title;
  return {
    source: 'library',
    titleId: id,
    kind,
    name,
    year,
    endYear,
    status: stub?.status ?? null,
    rating: stub?.rating ?? null,
    colour: stub?.colour ?? stubColourFor(id),
  };
}

/** The fields of a viewing as they are, to correct them. */
function valuesOf(viewing: TitleEntry['viewings'][number]): Values {
  const { watchedOn, datePrecision, seasonNumber, rating, reaction, completed } = viewing;
  const now = new Date();
  const date: DateChoice =
    datePrecision === 'unknown'
      ? 'unknown'
      : datePrecision !== 'day'
        ? 'kept'
        : watchedOn === dayOf(now)
          ? 'today'
          : watchedOn === dayBefore(now)
            ? 'yesterday'
            : 'pick';
  return {
    ...blank,
    season: seasonNumber,
    rating,
    reaction: reaction ?? '',
    date,
    picked: date === 'pick' ? (watchedOn ?? '') : '',
    finished: completed,
  };
}

/** What a choice of date says. None for a date that is to stay as it was. */
function dateOf({ date, picked }: Values) {
  if (date === 'kept') return {};
  if (date === 'unknown') return { watchedOn: null, datePrecision: 'unknown' as const };
  const now = new Date();
  const watchedOn = date === 'today' ? dayOf(now) : date === 'yesterday' ? dayBefore(now) : picked;
  return { watchedOn, datePrecision: 'day' as const };
}

/** What differs from the viewing as it is, so that nothing else is written over. */
function changesTo(from: Values, to: Values) {
  return {
    ...(to.season !== from.season && to.season !== null && { seasonNumber: to.season }),
    ...((to.date !== from.date || to.picked !== from.picked) && dateOf(to)),
    ...(to.rating !== from.rating && { rating: to.rating }),
    ...(to.reaction !== from.reaction && { reaction: to.reaction.trim() || null }),
    ...(to.finished !== from.finished && { completed: to.finished }),
  };
}

const nameOf = (chosen: Chosen) =>
  chosen.source === 'catalogue' ? chosen.match.name : chosen.name.trim();

const kindOf = (chosen: Chosen) =>
  chosen.source === 'catalogue' ? chosen.match.kind : chosen.kind;

/** A problem that the owner can put right before anything is sent. */
type Missing = 'name' | 'year' | 'date';

function missingIn(chosen: Chosen, values: Values): Missing | undefined {
  if (chosen.source === 'hand') {
    if (chosen.name.trim() === '') return 'name';
    if (chosen.year.trim() !== '' && !/^(18|19|20)\d\d$/.test(chosen.year.trim())) return 'year';
  }
  const needsDay = values.watched === 'yes' && values.date === 'pick';
  if (needsDay && (values.picked === '' || values.picked > dayOf(new Date()))) return 'date';
  return undefined;
}

/** Said when the title could not be added, because the library seems to have it. */
type Clash = { titleId: string; isDifferent: boolean };

const FIELDS = 'select, input:checked, input, textarea';

function Form({
  request,
  start,
  sheet,
  onSaved,
  returnFocus,
}: Props & { request: LogRequest; start: TitleEntry | undefined }) {
  const viewing =
    request.mode === 'edit'
      ? start?.viewings.find(({ id }) => id === request.viewingId)
      : undefined;
  const [initial] = useState<Values>(() => (viewing ? valuesOf(viewing) : blank));
  const [first] = useState<Chosen | null>(() => (start ? libraryTitle(start) : null));
  const [chosen, setChosen] = useState(first);
  const [values, setValues] = useState(initial);
  const [text, setText] = useState('');
  const [missing, setMissing] = useState<Missing>();
  const [clash, setClash] = useState<Clash>();
  const [isDifferent, setIsDifferent] = useState(false);
  /** The write that added the title, which Undo takes back with the rest. */
  const added = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const wantsFocus = useRef(false);
  const client = useQueryClient();
  const write = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt } = useAttempt();

  const titleId = chosen?.source === 'library' ? chosen.titleId : '';
  const entry = useQuery({ ...titleQuery(titleId), enabled: sheet.open && titleId !== '' }).data;
  const isDirty =
    JSON.stringify(values) !== JSON.stringify(initial) ||
    (request.mode === 'add' && (chosen !== null || text.trim() !== ''));
  const guard = useGuard(sheet, isDirty);

  const set = (change: Partial<Values>) => {
    setValues((now) => ({ ...now, ...change }));
    setMissing(undefined);
  };

  function choose(next: Chosen | null) {
    // What had focus goes with the choice, so what comes in its place takes it.
    wantsFocus.current = true;
    setChosen(next);
    setClash(undefined);
    set({ season: null });
  }

  function arrived(node: HTMLDivElement | null) {
    body.current = node;
    if (!node || !wantsFocus.current) return;
    wantsFocus.current = false;
    node.querySelector<HTMLElement>(FIELDS)?.focus({ preventScroll: true });
  }

  /** Puts a title that is not in the library into it, and gives its ID. */
  async function addTitle(title: Exclude<Chosen, { source: 'library' }>, different: boolean) {
    const answer =
      title.source === 'catalogue'
        ? await (async () => {
            const { kind, records } = title.match;
            const json = { kind, records, ...(different && { isDifferent: true }) };
            return write(json, (header) => api.titles['from-catalogues'].$post({ json, header }));
          })()
        : await (async () => {
            const year = title.year.trim();
            const json = {
              kind: title.kind,
              name: title.name.trim(),
              ...(year !== '' && { year: Number(year) }),
              ...(different && { isDifferent: true }),
            };
            return write(json, (header) => api.titles.$post({ json, header }));
          })();
    if (!answer.ok) {
      const { error } = answer;
      const there =
        'current' in error ? error.current.find((each) => each.entity === 'title') : null;
      if (there) {
        setClash({
          titleId: there.record.id,
          isDifferent: (error as { code: string }).code === 'title_exists',
        });
      }
      throw refused(error);
    }
    const made = answer.value.records.find((each) => each.entity === 'title');
    if (!made) throw new Error('An added title comes back');
    added.current = answer.value.writeId;
    // From here on it is the library's, so that trying again does not add it twice.
    setChosen(libraryTitle({ title: made.record, stub: null }));
    return made.record.id;
  }

  function finish(
    logged: Omit<Logged, 'name' | 'details' | 'colour' | 'wasWatched'>,
    message: string,
    writeId: string | null,
    title: Chosen,
  ) {
    const writeIds = [writeId, added.current].filter((id) => id !== null);
    say({ message, writeIds });
    guard.leave();
    onSaved?.({
      ...logged,
      name: nameOf(title),
      details: title.source === 'catalogue' ? detailsOf(title.match) : detailsOfChosen(title),
      colour: entry?.stub?.colour ?? stubColourFor(logged.titleId),
      wasWatched: title.source === 'library' && title.status === 'watched',
    });
  }

  async function save(title: Chosen, different: boolean) {
    const id = title.source === 'library' ? title.titleId : await addTitle(title, different);
    const name = nameOf(title);

    if (values.watched === 'no') {
      const json = { stubs: [{ titleId: id, status: 'want' as const }] };
      const answer = await write(json, (header) => api.stubs.$patch({ json, header }));
      if (!answer.ok) throw refused(answer.error);
      const [item] = answer.value.items;
      return finish(
        { what: 'wanted', titleId: id, status: 'want', rating: null },
        m.said_wanted({ name }),
        item?.writeId ?? null,
        title,
      );
    }

    if (request.mode === 'edit') {
      const changes = changesTo(initial, values);
      const stub = entry?.stub;
      if (Object.keys(changes).length === 0 || !stub) return guard.leave();
      const json = {
        viewingId: request.viewingId,
        seen: { id: stub.id, version: stub.version },
        ...changes,
      };
      const answer = await write(json, (header) => api.viewings.$patch({ json, header }));
      if (!answer.ok) throw refused(answer.error);
      const now = answer.value.records.find((each) => each.entity === 'stub')?.record;
      return finish(
        {
          what: 'edited',
          titleId: id,
          status: now?.status ?? stub.status,
          rating: now?.rating ?? null,
        },
        m.said_edited({ name }),
        answer.value.writeId,
        title,
      );
    }

    let season = values.season;
    if (kindOf(title) === 'series' && season === null) {
      // A title that was only just added has no seasons to go by.
      const known = added.current ? undefined : await client.ensureQueryData(titleQuery(id));
      season = known ? nextSeason(known.seasons, known.viewings) : 1;
    }
    const reaction = values.reaction.trim();
    const json = {
      viewings: [
        {
          titleId: id,
          ...(season !== null && { seasonNumber: season }),
          ...dateOf(values),
          ...(values.rating !== null && { rating: values.rating }),
          ...(reaction !== '' && { reaction }),
        },
      ],
    };
    const answer = await write(json, (header) => api.viewings.$post({ json, header }));
    if (!answer.ok) throw refused(answer.error);
    const [item] = answer.value.items;
    if (!item) throw new Error('A viewing has one reply');
    const stub = item.records.find((each) => each.entity === 'stub')?.record;
    const message =
      item.outcome !== 'already_logged'
        ? m.said_logged({ name })
        : item.notSaved.length > 0
          ? m.said_logged_partly({ name })
          : m.said_logged_before({ name });
    return finish(
      {
        what: 'logged',
        titleId: id,
        status: stub?.status ?? 'watched',
        rating: stub?.rating ?? null,
      },
      message,
      item.writeId,
      title,
    );
  }

  function submit(event: FormEvent<HTMLFormElement>, different = isDifferent) {
    event.preventDefault();
    if (!chosen) return;
    const problem = missingIn(chosen, values);
    setMissing(problem);
    setClash(undefined);
    if (problem) {
      const name = { name: 'name', year: 'year', date: 'picked' }[problem];
      body.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
      return;
    }
    attempt(() => save(chosen, different));
  }

  function remove() {
    const stub = entry?.stub;
    if (request.mode !== 'edit' || !stub || !chosen) return;
    attempt(async () => {
      const json = { viewingId: request.viewingId, seen: { id: stub.id, version: stub.version } };
      const answer = await write(json, (header) => api.viewings.$delete({ json, header }));
      if (!answer.ok) throw refused(answer.error);
      finish(
        { what: 'deleted', titleId: stub.titleId, status: stub.status, rating: stub.rating },
        m.said_deleted({ name: nameOf(chosen) }),
        answer.value.writeId,
        chosen,
      );
    });
  }

  const kind = chosen ? kindOf(chosen) : undefined;
  const offersWant =
    request.mode === 'add' &&
    chosen !== null &&
    (chosen.source !== 'library' || chosen.status === null);
  const action =
    request.mode === 'edit'
      ? m.save_changes()
      : values.watched === 'no'
        ? m.add_to_up_next()
        : m.log_viewing();

  return (
    <Sheet
      open={guard.open}
      onOpenChange={guard.onOpenChange}
      title={headingOf(request)}
      closeLabel={m.close()}
      initialFocus={() =>
        body.current?.querySelector<HTMLElement>(
          request.mode === 'add' ? '[name="title"]' : FIELDS,
        ) ?? null
      }
      {...(returnFocus && { returnFocus })}
    >
      <form className={styles.form} onSubmit={submit} noValidate>
        <div ref={arrived} className={styles.fields} key={chosen?.source ?? 'search'}>
          {chosen === null ? (
            <TitleSearch
              text={text}
              onText={setText}
              onHeld={(item) => choose(libraryTitle(item))}
              onMatch={(match) =>
                choose(
                  match.held
                    ? {
                        source: 'library',
                        titleId: match.held.titleId,
                        kind: match.kind,
                        name: match.name,
                        year: match.year,
                        endYear: match.endYear,
                        status: match.held.status,
                        rating: null,
                        colour: stubColourFor(match.held.titleId),
                      }
                    : { source: 'catalogue', match },
                )
              }
              onHand={() => choose({ source: 'hand', kind: 'film', name: text.trim(), year: '' })}
            />
          ) : (
            <>
              {chosen.source === 'hand' ? (
                <ByHand
                  title={chosen}
                  missing={missing}
                  onChange={(next) => {
                    setChosen(next);
                    setMissing(undefined);
                    setClash(undefined);
                  }}
                />
              ) : (
                <Ticket title={chosen} />
              )}
              {request.mode === 'add' && (
                <div>
                  <Button kind="quiet" onClick={() => choose(null)}>
                    {m.change_title()}
                  </Button>
                </div>
              )}
              {offersWant && (
                <Segmented<Values['watched']>
                  label={m.watched_label()}
                  labelHidden
                  name="watched"
                  options={[
                    { value: 'yes', label: m.watched_yes() },
                    { value: 'no', label: m.watched_no() },
                  ]}
                  value={values.watched}
                  onValueChange={(watched) => set({ watched })}
                />
              )}
              {values.watched === 'yes' && (
                <>
                  {kind === 'series' && (
                    <Season
                      entry={entry}
                      value={values.season}
                      onChange={(season) => set({ season })}
                    />
                  )}
                  <div className={styles.rating}>
                    <RatingInput
                      label={m.rating_field()}
                      name="rating"
                      value={values.rating}
                      onValueChange={(rating) => set({ rating })}
                    />
                    {values.rating !== null && (
                      <Button
                        kind="quiet"
                        onClick={(event) => {
                          // The button goes, so the ratings take the focus.
                          event.currentTarget.parentElement?.querySelector('input')?.focus();
                          set({ rating: null });
                        }}
                      >
                        {m.no_rating()}
                      </Button>
                    )}
                  </div>
                  <TextArea
                    label={m.reaction_field()}
                    name="reaction"
                    maxLength={MAX_REACTION_LENGTH}
                    value={values.reaction}
                    onValueChange={(reaction) => set({ reaction })}
                  />
                  <Segmented<DateChoice>
                    label={m.date_field()}
                    name="date"
                    options={[
                      ...(viewing && initial.date === 'kept'
                        ? [
                            {
                              value: 'kept' as const,
                              label: formatDate(
                                viewing.watchedOn ?? '',
                                viewing.datePrecision as 'month',
                              ),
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
                  {values.date === 'pick' && (
                    <TextField
                      label={m.date_picked()}
                      name="picked"
                      type="date"
                      max={dayOf(new Date())}
                      value={values.picked}
                      onValueChange={(picked) => set({ picked })}
                      error={missing === 'date' ? m.date_missing() : undefined}
                    />
                  )}
                  {!initial.finished && (
                    <label className={styles.check}>
                      <input
                        type="checkbox"
                        checked={values.finished}
                        onChange={(event) => set({ finished: event.currentTarget.checked })}
                      />
                      {m.finished_field()}
                    </label>
                  )}
                </>
              )}
              {request.mode === 'edit' && (
                <div>
                  <Button kind="danger" pending={isPending} onClick={remove}>
                    {m.delete_viewing()}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
        <div className={chosen || guard.isAsking ? styles.foot : styles.unfoot}>
          <p role="status" className={styles.news}>
            {isPending && m.saving()}
          </p>
          <div role="alert" className={styles.failure}>
            {failure?.message}
          </div>
          {clash && (
            <div className={styles.choices}>
              <Button
                kind="quiet"
                onClick={() => {
                  const known = client.fetchQuery(titleQuery(clash.titleId));
                  attempt(async () => choose(libraryTitle(await known)));
                }}
              >
                {m.use_that_one()}
              </Button>
              {clash.isDifferent && (
                <Button
                  kind="quiet"
                  onClick={() => {
                    setIsDifferent(true);
                    setClash(undefined);
                    if (chosen) attempt(() => save(chosen, true));
                  }}
                >
                  {m.it_is_different()}
                </Button>
              )}
            </div>
          )}
          {guard.isAsking ? (
            <Question onKeep={guard.keep} onDiscard={guard.leave} />
          ) : (
            chosen && (
              <Button type="submit" pending={isPending}>
                {action}
              </Button>
            )
          )}
        </div>
      </form>
    </Sheet>
  );
}

const detailsOfChosen = (title: Exclude<Chosen, { source: 'catalogue' }>) =>
  title.source === 'library'
    ? detailsOf(title)
    : detailsOf({ kind: title.kind, year: Number(title.year) || null, endYear: null });

/** The title that the form is about: its stub if it has one, and a blank one until then. */
function Ticket({ title }: { title: Exclude<Chosen, { source: 'hand' }> }) {
  if (title.source === 'catalogue') {
    return (
      <BlankStub>
        <h3 className={styles.blankName}>{title.match.name}</h3>
        <p className={styles.details}>{detailsOf(title.match)}</p>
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

function ByHand({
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
function Question({ onKeep, onDiscard }: { onKeep: () => void; onDiscard: () => void }) {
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
