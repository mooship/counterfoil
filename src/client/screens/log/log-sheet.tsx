import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { todayIn } from '#domain/day.ts';
import type { Status } from '#domain/status.ts';
import type { StubColour } from '#domain/stub-colour.ts';
import { stubColourFor } from '#domain/stub-colour.ts';
import { statusAfterViewing } from '#domain/viewing-status.ts';
import { Button } from '../../components/button.tsx';
import { Segmented } from '../../components/segmented.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSaved } from '../../frame/page-context.ts';
import { formatNumber } from '../../i18n/locale.ts';
import type { Change } from '../../offline/change.ts';
import { changeOf } from '../../offline/make-change.ts';
import { entryOf, type ShownEntry, useEntry, withPending } from '../../offline/pending.ts';
import { queueNow } from '../../offline/queue.ts';
import {
  correct as correctWaiting,
  submit as send,
  signedInAs,
  stubIn,
  titleIn,
  undo,
} from '../../offline/send.ts';
import { changeRefused } from '../../offline/words.ts';
import { m } from '../../paraglide/messages.js';
import { type ListedStub, stubsQuery, titleQuery } from '../../server/queries.ts';
import { preferencesQuery } from '../../server/settings.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Problem, useIsOnline, Waiting } from '../../states/states.tsx';
import { nextSeason } from '../title-data.ts';
import { type Side, sameFields, Versions } from '../versions.tsx';
import { ByHand, Question, Ticket, ViewingFields } from './fields.tsx';
import * as styles from './log.css.ts';
import { TitleSearch } from './title-search.tsx';
import { useGuard } from './use-guard.ts';
import {
  aboutOf,
  blank,
  type Chosen,
  changesTo,
  dateOf,
  detailsOfChosen,
  isOver,
  kindOf,
  libraryTitle,
  type Missing,
  matchTitle,
  missingIn,
  type NewTitle,
  nameOf,
  typedOver,
  type Values,
  valuesOf,
} from './values.ts';
// Fetched with the form, so that what it saves can be taken back without fetching more.
import '../../frame/saved-actions.tsx';

/** What the form was opened for. */
export type LogRequest = {
  /** A new one for each opening, so that the form starts again. */
  number: number;
} & (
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
  /** What was last saved has been taken back. */
  onUndone?: (() => void) | undefined;
  returnFocus?: (() => HTMLElement | null) | undefined;
};

/** The one form for adding a title, logging a viewing and correcting one. */
export function LogSheet({ request, ...props }: Props & { request: LogRequest | undefined }) {
  return request ? <Opened key={request.number} request={request} {...props} /> : null;
}

/** What is known here of a title whose own page was never loaded on this device. */
function useListedEntry(titleId: string, isWanted: boolean) {
  const client = useQueryClient();
  if (!isWanted) return undefined;
  const items = client.getQueryData(stubsQuery.queryKey)?.pages.flatMap((page) => page.items);
  const listed: ListedStub | undefined = items?.find(({ title }) => title.id === titleId);
  const about = listed
    ? { ...listed.title, titleId }
    : queueNow().find((change) => change.about.titleId === titleId)?.about;
  if (!about) return undefined;
  const { name, kind, year, endYear } = about;
  const entry = entryOf({ titleId, name, kind, year, endYear }, listed?.stub);
  return withPending(entry, queueNow());
}

/** Of the device, for while the one of the library cannot be read. */
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A title that is known already is read first, as the form starts from what is there. */
function Opened({ request, ...props }: Props & { request: LogRequest }) {
  const titleId = request.mode === 'add' ? '' : request.titleId;
  const isOnline = useIsOnline();
  const known = useEntry(titleId, props.sheet.open);
  const listed = useListedEntry(titleId, titleId !== '' && !isOnline && !known.data);
  // One that is to be corrected has to be there.
  const isKnown =
    request.mode !== 'edit' || listed?.viewings.some(({ id }) => id === request.viewingId);
  const entry = known.data ?? (isKnown ? listed : undefined);
  // Which day it is goes by it, and a viewing to correct is shown by that day.
  const preferences = useQuery({ ...preferencesQuery, enabled: props.sheet.open });
  const zone = preferences.data?.timeZone ?? (isOnline ? undefined : deviceZone());

  const isUnread = request.mode !== 'add' && !entry;
  const isUndated = request.mode === 'edit' && !zone;
  if (isUnread || isUndated) {
    const error = known.error ?? (isUndated ? preferences.error : null);
    return (
      <Sheet {...props.sheet} title={headingOf(request)} closeLabel={m.close()}>
        {error ? (
          <Problem
            message={error.message}
            action={m.try_again()}
            onAction={() => {
              known.refetch();
              preferences.refetch();
            }}
          />
        ) : (
          <Waiting />
        )}
      </Sheet>
    );
  }
  return <Form request={request} start={entry} zone={zone} {...props} />;
}

const headingOf = ({ mode }: LogRequest) =>
  ({ add: m.add_heading, log: m.log_heading, edit: m.edit_heading })[mode]();

/** The stub as it was when its values were read, which a change elsewhere must not get past. */
const seenIn = (entry: ShownEntry | undefined) =>
  entry?.stub && { id: entry.stub.id, version: entry.stub.version, rating: entry.stub.rating };

/** Said when the title could not be added, because the library seems to have it. */
type Clash = { titleId: string; isDifferent: boolean };

type Added = { titleId: string; name: string; writeId: string | null };

/** The first field as it is read, and of a set of choices the one that is made. */
function firstField(root: HTMLElement | null): HTMLElement | null {
  const first = root?.querySelector<HTMLInputElement>('select, input, textarea');
  if (first?.type !== 'radio') return first ?? null;
  return root?.querySelector<HTMLElement>(`input[name="${first.name}"]:checked`) ?? first;
}

function Form({
  request,
  start,
  zone,
  sheet,
  onSaved,
  onUndone,
  returnFocus,
}: Props & { request: LogRequest; start: ShownEntry | undefined; zone: string | undefined }) {
  const viewing =
    request.mode === 'edit'
      ? start?.viewings.find(({ id }) => id === request.viewingId)
      : undefined;
  const [initial, setInitial] = useState<Values>(() =>
    viewing && zone ? valuesOf(viewing, zone) : blank,
  );
  const [seen, setSeen] = useState(() => seenIn(start));
  const [first] = useState<Chosen | null>(() => (start ? libraryTitle(start) : null));
  const [chosen, setChosen] = useState(first);
  const [values, setValues] = useState(initial);
  const [text, setText] = useState('');
  const [missing, setMissing] = useState<Missing>();
  const [clash, setClash] = useState<Clash>();
  const [isDifferent, setIsDifferent] = useState(false);
  /** The title that was added on the way, for as long as nothing is logged of it. */
  const [added, setAdded] = useState<Added>();
  /** What was changed elsewhere of the very fields that were changed here. */
  const [other, setOther] = useState<{ mine: Side; theirs: Side; fresh: Values }>();
  const body = useRef<HTMLDivElement>(null);
  const wantsFocus = useRef(false);
  const lastFocus = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const say = useSaved();
  const { failure, isPending, attempt, clear } = useAttempt();

  const titleId = chosen?.source === 'library' ? chosen.titleId : '';
  const entry = useEntry(titleId, sheet.open).data;
  const isDirty =
    JSON.stringify(values) !== JSON.stringify(initial) ||
    (request.mode === 'add' && (chosen !== null || text.trim() !== ''));

  function undoTitle({ writeId, titleId, name }: Added) {
    // None for a repeat of a write that had already been taken back.
    if (writeId === null) return;
    const about = { titleId, name, kind: 'film' as const, year: null, endYear: null };
    undo(client, writeId, about).then((answer) => {
      if (answer.state === 'refused') say({ message: m.added_only({ name }), writeIds: [writeId] });
    });
  }

  function takeBack() {
    // What is on its way says for itself how it ends.
    if (isPending) return;
    setAdded(undefined);
    if (added) undoTitle(added);
  }

  const guard = useGuard(sheet, isDirty, takeBack);

  const set = (change: Partial<Values>) => {
    setValues((now) => ({ ...now, ...change }));
    setMissing(undefined);
    setOther(undefined);
  };

  function choose(next: Chosen | null) {
    // What had focus goes with the choice, so what comes in its place takes it.
    wantsFocus.current = true;
    takeBack();
    clear();
    setIsDifferent(false);
    setChosen(next);
    setClash(undefined);
    set({ season: null });
  }

  function arrived(node: HTMLDivElement | null) {
    body.current = node;
    if (!node || !wantsFocus.current) return;
    wantsFocus.current = false;
    firstField(node)?.focus({ preventScroll: true });
  }

  /** The change that puts a title into the library, which those after it name it by. */
  function addingOf(title: NewTitle, different: boolean): Change {
    const isDifferent = different && { isDifferent: true };
    const about = aboutOf(title);
    if (title.source === 'catalogue') {
      const { kind, records } = title.match;
      return changeOf('match', about, { kind, records, ...isDifferent });
    }
    const { kind, name, year } = about;
    return changeOf('add', about, { kind, name, ...(year !== null && { year }), ...isDifferent });
  }

  const timeZone = async () => {
    const known = zone ?? client.getQueryData(preferencesQuery.queryKey)?.timeZone;
    if (known) return known;
    if (!onlineManager.isOnline()) return deviceZone();
    return (await client.fetchQuery(preferencesQuery)).timeZone;
  };

  function finish(
    logged: Pick<Logged, 'what' | 'titleId' | 'status' | 'rating'>,
    message: string,
    writes: (string | null | undefined)[],
    title: Chosen,
  ) {
    const writeIds = writes.filter((id) => typeof id === 'string');
    const about = { ...aboutOf(title), titleId: logged.titleId };
    say({ message, writeIds, about, ...(onUndone && { onUndone }) });
    setAdded(undefined);
    guard.leave();
    onSaved?.({
      ...logged,
      name: nameOf(title),
      details: detailsOfChosen(title),
      colour: entry?.stub?.colour ?? stubColourFor(logged.titleId),
      wasWatched: title.source === 'library' && title.status === 'watched',
    });
  }

  /** After a change elsewhere: what is there now, under what was typed here. */
  async function reread() {
    const fresh = await client.fetchQuery({ ...titleQuery(titleId), staleTime: 0 });
    setSeen(seenIn(fresh));
    const there = fresh.viewings.find((each) => each.id === viewing?.id);
    if (!there || !viewing) return;
    const zoneNow = await timeZone();
    const next = valuesOf(there, zoneNow);
    const mine = changesTo(initial, values, zoneNow);
    const theirs = sameFields(mine, there);
    // Where only one side changed something, there is nothing to choose.
    if (isOver(sameFields(mine, viewing), theirs)) setOther({ mine, theirs, fresh: next });
    setValues((typed) => typedOver(initial, typed, next));
    setInitial(next);
  }

  async function refuse(error: { code: string; message: string }): Promise<never> {
    if (error.code === 'conflict') await reread();
    throw changeRefused(error);
  }

  async function correct(title: Chosen, viewingId: string) {
    const from = signedInAs();
    const changes = changesTo(initial, values, await timeZone());
    if (Object.keys(changes).length === 0 || !seen) return guard.leave();
    const about = aboutOf(title);
    const { name } = about;
    // One that is still on this device alone is put right there, and not corrected after.
    const isPutRight = await correctWaiting(client, viewingId, (change) => {
      if (change.kind !== 'log') return change;
      const viewings = change.body.viewings.map((item) => ({ ...item, ...changes }));
      return { ...change, body: { viewings } };
    });
    if (isPutRight) {
      say({ message: m.said_edited({ name }), writeIds: [] });
      return guard.leave();
    }
    const change = changeOf('edit', about, {
      viewingId,
      seen: { id: seen.id, version: seen.version },
      ...changes,
    });
    const answer = await send(client, [change], from);
    if (answer.state === 'refused') return refuse(answer.error);
    const stub = answer.state === 'done' ? stubIn(answer.replies[0] ?? {}) : entry?.stub;
    const rating = stub?.rating ?? null;
    // A film's rating can follow the viewing's, and nothing is changed without saying.
    const message =
      answer.state === 'waiting'
        ? m.waiting_edited({ name })
        : about.kind !== 'film' || rating === seen.rating
          ? m.said_edited({ name })
          : rating === null
            ? m.said_edited_unrated({ name })
            : m.said_edited_rated({ name, rating: formatNumber(rating) });
    finish(
      { what: 'edited', titleId, status: stub?.status ?? 'watched', rating },
      message,
      [answer.state === 'done' ? answer.replies[0]?.writeId : change.id],
      title,
    );
  }

  /** Pressed before it had arrived. A title that is being added has nothing to be read. */
  const readEntry = async (title: Chosen) =>
    title.source === 'library' && !added && onlineManager.isOnline()
      ? client.fetchQuery(titleQuery(title.titleId))
      : undefined;

  /** The viewing as it is to be logged, or null for a title that is only wanted. */
  async function viewingToLog(title: Chosen) {
    let { season } = values;
    if (kindOf(title) === 'series' && season === null) {
      const known = entry ?? (await readEntry(title));
      season = known ? nextSeason(known.seasons, known.viewings) : 1;
      // Held, so that what is on screen is what was sent.
      set({ season });
    }
    const reaction = values.reaction.trim();
    return {
      ...(season !== null && { seasonNumber: season }),
      ...dateOf(values, await timeZone()),
      ...(values.rating !== null && { rating: values.rating }),
      ...(reaction !== '' && { reaction }),
    };
  }

  async function save(title: Chosen, different: boolean) {
    if (request.mode === 'edit') return correct(title, request.viewingId);
    const from = signedInAs();
    const about = aboutOf(title);
    const { name } = about;
    const adding = title.source === 'library' ? undefined : addingOf(title, different);
    const id = adding?.id ?? about.titleId;
    const ofTitle = { ...about, titleId: id };
    const isWanted = values.watched === 'no';
    const change = isWanted
      ? // Offered only for a title without a stub, and one made elsewhere since is left alone.
        changeOf('want', ofTitle, { stubs: [{ titleId: id, status: 'want', seen: null }] })
      : changeOf('log', ofTitle, {
          viewings: [{ titleId: id, ...(await viewingToLog(title)) }],
        });

    const answer = await send(client, adding ? [adding, change] : [change], from);
    const what = isWanted ? 'wanted' : 'logged';
    if (answer.state === 'waiting') {
      const status = isWanted
        ? 'want'
        : statusAfterViewing({ kind: kindOf(title), completed: true });
      return finish(
        { what, titleId: id, status, rating: values.rating },
        isWanted ? m.waiting_wanted({ name }) : m.waiting_logged({ name }),
        [change.id, adding?.id ?? added?.writeId],
        title,
      );
    }
    const replies = [...answer.replies];
    const addition = adding && replies.shift();
    const made = addition && titleIn(addition);
    if (answer.state === 'refused') {
      if (made) {
        setAdded({ titleId: made.id, name, writeId: addition.writeId });
        // From here on it is the library's, so that trying again does not add it twice.
        setChosen(libraryTitle({ title: made, stub: null }));
      } else if (adding) {
        const there = titleIn({ records: answer.error.current ?? [] });
        const isDifferent = answer.error.code === 'title_exists';
        if (there) setClash({ titleId: there.id, isDifferent });
      }
      throw changeRefused(answer.error);
    }
    const [reply] = replies;
    if (!reply) throw new Error('A change has one reply');
    const stub = stubIn(reply);
    const status = stub?.status ?? (isWanted ? 'want' : 'watched');
    const message = isWanted
      ? m.said_wanted({ name })
      : reply.outcome !== 'already_logged'
        ? m.said_logged({ name })
        : reply.notSaved.length > 0
          ? m.said_logged_partly({ name })
          : m.said_logged_before({ name });
    finish(
      { what, titleId: made?.id ?? id, status, rating: isWanted ? null : (stub?.rating ?? null) },
      message,
      [reply.writeId, addition ? addition.writeId : added?.writeId],
      title,
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chosen) return;
    const problem = missingIn(chosen, values, zone && todayIn(zone, new Date()));
    setMissing(problem);
    setClash(undefined);
    if (problem) {
      const name = { name: 'name', year: 'year', date: 'picked' }[problem];
      const field = body.current?.querySelector<HTMLElement>(`[name="${name}"]`);
      field?.focus();
      // Once what is wrong is said under it, all of the field is brought into view.
      requestAnimationFrame(() =>
        field?.closest('span')?.parentElement?.scrollIntoView({ block: 'nearest' }),
      );
      return;
    }
    setOther(undefined);
    attempt(() => save(chosen, isDifferent));
  }

  function remove() {
    if (request.mode !== 'edit' || !seen || !chosen) return;
    attempt(async () => {
      const about = aboutOf(chosen);
      const { name } = about;
      const change = changeOf('delete', about, {
        viewingId: request.viewingId,
        seen: { id: seen.id, version: seen.version },
      });
      // One that waits is taken back, as nothing is in the library yet to be deleted.
      const isHere = queueNow().some(({ id }) => id === request.viewingId);
      const answer = await (isHere ? undo(client, request.viewingId) : send(client, [change]));
      if (answer.state === 'refused') return refuse(answer.error);
      const isWaiting = answer.state === 'waiting';
      const undoes = isWaiting ? change.id : answer.replies[0]?.writeId;
      finish(
        { what: 'deleted', titleId, status: entry?.stub?.status ?? 'watched', rating: seen.rating },
        isWaiting ? m.waiting_deleted({ name }) : m.said_deleted({ name }),
        [isHere ? null : undoes],
        chosen,
      );
    });
  }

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
        request.mode === 'add'
          ? (body.current?.querySelector<HTMLElement>('[name="title"]') ?? null)
          : firstField(body.current)
      }
      {...(returnFocus && { returnFocus })}
    >
      <form
        className={styles.form}
        onSubmit={submit}
        onFocus={({ target }) => {
          if (body.current?.contains(target)) lastFocus.current = target;
        }}
        noValidate
      >
        <div
          ref={arrived}
          className={chosen ? styles.fields : styles.searching}
          key={chosen?.source ?? 'search'}
        >
          {chosen === null ? (
            <TitleSearch
              text={text}
              onText={setText}
              onHeld={(item) => choose(libraryTitle(item))}
              onMatch={(match) => choose(matchTitle(match))}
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
                  <button type="button" className={styles.change} onClick={() => choose(null)}>
                    {m.change_title()}
                  </button>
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
                <ViewingFields
                  values={values}
                  set={set}
                  isSeries={kindOf(chosen) === 'series'}
                  entry={entry}
                  kept={initial.date === 'kept' ? viewing : undefined}
                  today={zone && todayIn(zone, new Date())}
                  isUnfinished={!initial.finished}
                  missing={missing}
                />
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
            {failure && added && <p>{m.added_only({ name: added.name })}</p>}
            {failure?.message}
          </div>
          {failure && other && (
            <>
              <Versions mine={other.mine} theirs={other.theirs} />
              <Button
                kind="quiet"
                onClick={() => {
                  set(other.fresh);
                  clear();
                  firstField(body.current)?.focus();
                }}
              >
                {m.keep_library()}
              </Button>
            </>
          )}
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
            <Question
              onKeep={() => {
                guard.keep();
                lastFocus.current?.focus();
              }}
              onDiscard={guard.discard}
            />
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
