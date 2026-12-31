import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { todayIn } from '#domain/day.ts';
import type { Status } from '#domain/status.ts';
import type { StubColour } from '#domain/stub-colour.ts';
import { stubColourFor } from '#domain/stub-colour.ts';
import { Button } from '../../components/button.tsx';
import { Sheet } from '../../components/sheet.tsx';
import { useSaved } from '../../frame/page-context.ts';
import { formatNumber } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import { refreshLibrary } from '../../server/after-write.ts';
import { api } from '../../server/api.ts';
import { type TitleEntry, titleQuery } from '../../server/later-queries.ts';
import { preferencesQuery } from '../../server/settings.ts';
import { isUndecided, useWrite } from '../../server/write.ts';
import { useAttempt } from '../../sign-in/use-attempt.ts';
import { Problem, Waiting } from '../../states/states.tsx';
import { listOfReasons } from '../reason-words.ts';
import { nextSeason } from '../title-data.ts';
import { ByHand, Ticket, ViewingFields } from './fields.tsx';
import { Foot, firstField, focusArrived, Question, Unsaved } from './foot.tsx';
import { LinkSheet } from './link-sheet.tsx';
import * as styles from './log.css.ts';
import { addTitle, type NewTitle, refused } from './save.ts';
import { SeasonDateSheet } from './season-date-sheet.tsx';
import { type Outcome, type Saving, sendEverySeason, sendViewing } from './send.ts';
import { TitleSearch } from './title-search.tsx';
import { useGuard } from './use-guard.ts';
import {
  blank,
  type Chosen,
  changesTo,
  dateOf,
  detailsOfChosen,
  kindOf,
  libraryTitle,
  type Missing,
  matchTitle,
  missingIn,
  nameOf,
  replacedBy,
  replacesVerdict,
  typedOver,
  type Values,
  valuesOf,
  verdictChanges,
} from './values.ts';
import { VerdictSheet } from './verdict-sheet.tsx';
// Fetched with the form, so that what it saves can be taken back without fetching more.
import '../../frame/saved-actions.tsx';

/** What the form was opened for. */
export type LogRequest = {
  /** A new one for each opening, so that the form starts again. */
  number: number;
} & (
  | { mode: 'add' }
  | { mode: 'verdict'; titleId: string }
  /** The owner's own date for one season. */
  | { mode: 'season-date'; titleId: string; season: number }
  | { mode: 'log'; titleId: string }
  /** The catalogue record of a title that was typed by hand. */
  | { mode: 'link'; titleId: string }
  /** `ratesSeason` names the season in the heading, where rating it is what was offered. */
  | { mode: 'edit'; titleId: string; viewingId: string; ratesSeason?: number }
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

/** A title that is known already is read first, as the form starts from what is there. */
function Opened({ request, ...props }: Props & { request: LogRequest }) {
  const titleId = request.mode === 'add' ? '' : request.titleId;
  const entry = useQuery({ ...titleQuery(titleId), enabled: props.sheet.open && titleId !== '' });
  // Which day it is goes by it, and a viewing to correct is shown by that day.
  const preferences = useQuery({ ...preferencesQuery, enabled: props.sheet.open });
  const zone = preferences.data?.timeZone;

  const isUnread = request.mode !== 'add' && !entry.data;
  const isUndated = request.mode === 'edit' && !zone;
  let wait: ReactNode;
  if (isUnread || isUndated) {
    const error = entry.error ?? (isUndated ? preferences.error : null);
    wait = error ? (
      <Problem
        message={error.message}
        action={m.try_again()}
        onAction={() => {
          entry.refetch();
          preferences.refetch();
        }}
      />
    ) : (
      <Waiting />
    );
  }
  if (request.mode === 'verdict') {
    // Only a title with a stub offers it.
    if (!wait && !entry.data?.stub) return null;
    return (
      <VerdictSheet
        sheet={props.sheet}
        titleId={titleId}
        entry={entry.data}
        wait={wait}
        returnFocus={props.returnFocus}
      />
    );
  }
  if (request.mode === 'season-date') {
    return (
      <SeasonDateSheet
        sheet={props.sheet}
        titleId={titleId}
        season={request.season}
        entry={entry.data}
        wait={wait}
        returnFocus={props.returnFocus}
      />
    );
  }
  if (request.mode === 'link') {
    return (
      <LinkSheet
        sheet={props.sheet}
        entry={entry.data}
        wait={wait}
        returnFocus={props.returnFocus}
      />
    );
  }
  return <Form request={request} start={entry.data} zone={zone} wait={wait} {...props} />;
}

type FormRequest = Exclude<LogRequest, { mode: 'verdict' | 'season-date' | 'link' }>;

function headingOf(request: FormRequest) {
  if (request.mode === 'edit' && request.ratesSeason !== undefined) {
    return m.rate_season({ season: formatNumber(request.ratesSeason) });
  }
  const headings = {
    add: m.add_heading,
    log: m.log_heading,
    edit: m.edit_heading,
    verdict: m.verdict_heading,
  };
  return headings[request.mode]();
}

/** The stub as it was when its values were read, which a change elsewhere must not get past. */
const seenIn = (entry: TitleEntry | undefined) =>
  entry?.stub && { id: entry.stub.id, version: entry.stub.version, rating: entry.stub.rating };

type Stubbed = { entity: string; record: unknown };

/** What a correction came to, for the message about the first write and this one. */
const changedBy = ({ writeId, records }: { writeId: string | null; records: Stubbed[] }) => ({
  writeId,
  stub: records.find((each) => each.entity === 'stub')?.record as Saving['stub'],
});

/** Said when the title could not be added, because the library seems to have it. */
type Clash = { titleId: string; isDifferent: boolean };

type Added = { titleId: string; name: string; writeId: string | null };

/** What a title can be kept as without a viewing. */
type Kept = 'want' | 'watching';

/** A log that was sent and not answered, so that the server may or may not have it. */
type Sent = {
  stamp: string;
  values: Values;
  /** Sends it again as it was. */
  send: () => Promise<Outcome>;
  /** Filled in once it is known to have been saved. */
  saved?: Saving;
};

const stampOf = (titleId: string, values: Values) => JSON.stringify([titleId, values]);

function Form({
  request,
  start,
  zone,
  wait,
  sheet,
  onSaved,
  onUndone,
  returnFocus,
}: Props & {
  request: FormRequest;
  start: TitleEntry | undefined;
  zone: string | undefined;
  /** Said in place of the form while what it starts from is still to be read. */
  wait: ReactNode;
}) {
  // The sheet is one from the wait to the form, so that it rises once.
  const [isRead, setIsRead] = useState(!wait);
  const viewing =
    request.mode === 'edit'
      ? start?.viewings.find(({ id }) => id === request.viewingId)
      : undefined;
  const [initial, setInitial] = useState<Values>(() =>
    viewing && zone ? valuesOf(viewing, zone) : blank,
  );
  const [seen, setSeen] = useState(() => seenIn(start));
  const [chosen, setChosen] = useState<Chosen | null>(() => (start ? libraryTitle(start) : null));
  const [values, setValues] = useState(initial);
  const [text, setText] = useState('');
  const [missing, setMissing] = useState<Missing>();
  const [clash, setClash] = useState<Clash>();
  const [isDifferent, setIsDifferent] = useState(false);
  /** The title that was added on the way, for as long as nothing is logged of it. */
  const [added, setAdded] = useState<Added>();
  /** Asked before what the series says is replaced by what is given with every season. */
  const [isReplacing, setIsReplacing] = useState(false);
  /** A title that is new to the library is asked about first, and only "seen" takes a form. */
  const [isSeen, setIsSeen] = useState(false);
  /** The status to keep the title with, without a viewing, as last pressed. */
  const keeping = useRef<Kept | null>(null);
  /** A log as it was first sent, to be sent again as it was until it is answered. */
  const sent = useRef<Sent>(null);
  const body = useRef<HTMLDivElement>(null);
  // A form that comes after its wait takes the focus, which the sheet gave to something else.
  const wantsFocus = useRef(!isRead);
  const wantsSave = useRef(false);
  const hasTabbed = useRef(false);
  const lastFocus = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const write = useWrite();
  const writeBack = useWrite();
  const say = useSaved();
  const { failure, isPending, attempt, clear } = useAttempt();

  if (!isRead && !wait) {
    const values = viewing && zone ? valuesOf(viewing, zone) : blank;
    setIsRead(true);
    setInitial(values);
    setValues(values);
    setSeen(seenIn(start));
    setChosen(start ? libraryTitle(start) : null);
  }

  const titleId = chosen?.source === 'library' ? chosen.titleId : '';
  const entry = useQuery({ ...titleQuery(titleId), enabled: sheet.open && titleId !== '' }).data;
  const isDirty =
    JSON.stringify(values) !== JSON.stringify(initial) ||
    (request.mode === 'add' && (chosen !== null || text.trim() !== ''));

  const offersWant =
    request.mode === 'add' &&
    chosen !== null &&
    (chosen.source !== 'library' || chosen.status === null);
  const isChoosing = offersWant && !isSeen;

  /** What became of a log that was not answered, by sending it again as it was. */
  async function findOut(first: Sent) {
    if (first.saved) return { saved: first.saved };
    const answer = await first.send();
    if (!answer.ok) return { error: answer.error };
    first.saved = answer.saved;
    return { saved: first.saved };
  }

  const undo = (writeId: string) => {
    const json = { writeId };
    // Only ever of a title that was added on the way, which is in no list.
    return writeBack(json, (header) => api.changes.undo.$post({ json, header }), null);
  };

  function undoTitle({ writeId, name }: Added) {
    // None for a repeat of a write that had already been taken back.
    if (writeId === null) return;
    undo(writeId).then((answer) => {
      if (!answer.ok) say({ message: m.added_only({ name }), writeIds: [writeId] });
    });
  }

  /**
   * The form is left, or turned to another title, with a viewing sent. It is never sent again
   * from here, as that would save what is being thrown away if the first never arrived. A
   * title that was added on the way is taken back by its own undo only, which the server
   * refuses where there is a viewing of it.
   */
  async function abandon(first: Sent, name: string, title: Added | undefined, maybe: string) {
    const addedBy = title?.writeId ?? null;
    if (first.saved) {
      const writeIds = [first.saved.writeId, addedBy].filter((id) => typeof id === 'string');
      return say({ message: m.said_logged({ name }), writeIds });
    }
    const answer = addedBy === null ? undefined : await undo(addedBy);
    if (answer?.ok) return say({ message: m.nothing_saved({ name }), writeIds: [] });
    // What could not be asked can be tried again, and what was refused cannot.
    const isUnasked = answer !== undefined && isUndecided(answer.error);
    say({ message: maybe, writeIds: isUnasked && addedBy !== null ? [addedBy] : [] });
    // So that where the owner is told to look shows what is there now.
    await refreshLibrary(client, title?.titleId ?? (titleId || undefined));
  }

  function takeBack() {
    // What is on its way says for itself how it ends.
    if (isPending) return;
    const first = sent.current;
    sent.current = null;
    setAdded(undefined);
    if (first && chosen) {
      const name = nameOf(chosen);
      void abandon(first, name, added, m.maybe_logged({ name }));
    } else if (added) undoTitle(added);
  }

  const guard = useGuard(sheet, isDirty, takeBack);

  const set = (change: Partial<Values>) => {
    setValues((now) => ({ ...now, ...change }));
    setMissing(undefined);
    setIsReplacing(false);
  };

  function choose(next: Chosen | null) {
    // What had focus goes with the choice, so what comes in its place takes it.
    wantsFocus.current = true;
    takeBack();
    clear();
    setIsDifferent(false);
    setIsSeen(false);
    setChosen(next);
    setClash(undefined);
    // A date that every season set goes with it.
    set({ season: null, ...(values.season === 'every' && { date: blank.date }) });
  }

  function arrivedFields(node: HTMLDivElement | null) {
    if (!node || !wantsFocus.current) return;
    wantsFocus.current = false;
    focusArrived(node, hasTabbed.current);
    hasTabbed.current = false;
  }

  function arrived(node: HTMLDivElement | null) {
    body.current = node;
    arrivedFields(node);
  }

  function arrivedKept(node: HTMLDivElement | null) {
    if (!node || !wantsSave.current) return;
    wantsSave.current = false;
    node.querySelector('button')?.focus();
  }

  async function add(title: NewTitle, different: boolean): Promise<Added> {
    const answer = await addTitle(write, title, different);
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
    const now = { titleId: made.record.id, name: nameOf(title), writeId: answer.value.writeId };
    setAdded(now);
    // From here on it is the library's, so that trying again does not add it twice.
    setChosen(libraryTitle({ title: made.record, stub: null }));
    return now;
  }

  const timeZone = async () => (await client.ensureQueryData(preferencesQuery)).timeZone;

  function finish(
    logged: Omit<Logged, 'name' | 'details' | 'colour' | 'wasWatched'>,
    message: string,
    writes: (string | null)[],
    title: Chosen,
    before: Added | undefined = added,
  ) {
    const writeIds = [...writes, before?.writeId].filter((id) => typeof id === 'string');
    sent.current = null;
    say({ message, writeIds, ...(onUndone && { onUndone }) });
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
    if (!there) return;
    const next = valuesOf(there, await timeZone());
    setValues((typed) => typedOver(initial, typed, next));
    setInitial(next);
  }

  async function refuse(error: unknown): Promise<never> {
    if ((error as { code: string }).code === 'conflict') await reread();
    throw refused(error);
  }

  async function correct(title: Chosen, viewingId: string) {
    const zoneNow = await timeZone();
    const changes = changesTo(initial, values, zoneNow);
    if (Object.keys(changes).length === 0 || !seen) return guard.leave();
    const json = { viewingId, seen: { id: seen.id, version: seen.version }, ...changes };
    const answer = await write(json, (header) => api.viewings.$patch({ json, header }), titleId);
    if (!answer.ok) return refuse(answer.error);
    const stub = answer.value.records.find((each) => each.entity === 'stub')?.record;
    const name = nameOf(title);
    const rating = stub?.rating ?? null;
    // A film's rating can follow the viewing's, and nothing is changed without saying.
    const message =
      kindOf(title) !== 'film' || rating === seen.rating
        ? m.said_edited({ name })
        : rating === null
          ? m.said_edited_unrated({ name })
          : m.said_edited_rated({ name, rating: formatNumber(rating) });
    finish(
      { what: 'edited', titleId, status: stub?.status ?? 'watched', rating },
      message,
      [answer.value.writeId],
      title,
    );
  }

  /**
   * The form has changed since a viewing was sent and not answered. If that one was saved,
   * what has changed is a correction of it, and never a second viewing.
   */
  async function settle(title: Chosen, first: Sent): Promise<boolean> {
    const { saved, error } = await findOut(first);
    if (!saved) {
      if (isUndecided(error)) throw refused(error);
      sent.current = null;
      return false;
    }
    const name = nameOf(title);
    const writes = [saved.writeId];
    let { stub } = saved;
    let message = m.saved_without_change({ name });
    // Not watched after all is nothing that a correction can say. Nor is every season turned
    // to one, as what is said now is of that season and not of the series.
    const isOneOfAll = first.values.season === 'every' && values.season !== 'every';
    if (keeping.current === null && !isOneOfAll) {
      const correction = await correctionOf(first, saved);
      const answer = correction && (await correction.send());
      if (answer && !answer.ok) {
        if (isUndecided(answer.error)) throw refused(answer.error);
      } else {
        message =
          correction?.isAll === false ? m.said_logged_as_first({ name }) : m.said_logged({ name });
        if (answer) {
          writes.unshift(answer.writeId);
          stub = answer.stub ?? stub;
        }
      }
    }
    const status = stub?.status ?? 'watched';
    const rating = stub?.rating ?? null;
    finish({ what: 'logged', titleId, status, rating }, message, writes, title);
    return true;
  }

  /**
   * What would make the saved log what the form now says. A viewing is edited; of every season,
   * only what was said of the series can be, and `isAll` says whether that is all of it.
   */
  async function correctionOf(first: Sent, { viewingId, stub }: Saving) {
    if (!stub) return undefined;
    const seenNow = { id: stub.id, version: stub.version };
    if (viewingId !== null) {
      const changes = changesTo(first.values, values, await timeZone());
      // Every season, chosen after one was saved, is not a correction of that one.
      const isAll = values.season !== 'every';
      if (Object.keys(changes).length === 0) return { isAll, send: async () => undefined };
      const json = { viewingId, seen: seenNow, ...changes };
      return {
        isAll,
        send: async () => {
          const answer = await write(
            json,
            (header) => api.viewings.$patch({ json, header }),
            titleId,
          );
          return answer.ok ? { ok: true as const, ...changedBy(answer.value) } : answer;
        },
      };
    }
    const changed = verdictChanges(first.values, values);
    // As when it is first sent.
    const changes = {
      ...changed,
      ...(values.season === 'every' && changed.rating != null && { reasons: values.reasons }),
    };
    const isAll =
      values.season === 'every' &&
      values.date === first.values.date &&
      values.picked === first.values.picked;
    if (Object.keys(changes).length === 0) return { isAll, send: async () => undefined };
    const json = { stubs: [{ titleId, seen: seenNow, ...changes }] };
    return {
      isAll,
      send: async () => {
        const answer = await write(json, (header) => api.stubs.$patch({ json, header }), titleId);
        if (!answer.ok) return answer;
        const [item] = answer.value.items;
        if (!item) throw new Error('A changed stub has one reply');
        return { ok: true as const, ...changedBy(item) };
      },
    };
  }

  /** The write of one log, as it is now said. */
  async function sendingOf(id: string, now: Values): Promise<Sent['send']> {
    const { season } = now;
    const reaction = now.reaction.trim();
    const said = {
      ...(now.rating !== null && { rating: now.rating }),
      ...(reaction !== '' && { reaction }),
      // With a rating of the series, the tapped set goes even when empty, so that no old
      // reason is left beside a new score.
      ...((now.reasons.length > 0 || (season === 'every' && now.rating !== null)) && {
        reasons: now.reasons,
      }),
    };
    const date = dateOf(now, await timeZone());
    if (season === 'every') {
      const stub = entry?.stub;
      // Asked first, or it would not have come this far.
      const seenNow = stub && replacesVerdict(stub, now) && { id: stub.id, version: stub.version };
      const json = { titleId: id, ...date, ...said, ...(seenNow && { seen: seenNow }) };
      return () => sendEverySeason(write, json);
    }
    const viewing = {
      titleId: id,
      ...(season !== null && { seasonNumber: season }),
      ...date,
      ...said,
    };
    return () => sendViewing(write, { viewings: [viewing] });
  }

  async function log(title: Chosen, id: string, before: Added | undefined) {
    let { season } = values;
    if (kindOf(title) === 'series' && season === null) {
      // A title that was only just added has no seasons to go by.
      const known = before ? undefined : await client.ensureQueryData(titleQuery(id));
      season = known ? nextSeason(known.seasons, known.viewings) : 1;
      // Held, so that what is on screen is what was sent.
      set({ season });
    }
    const now = { ...values, season };
    const stamp = stampOf(id, now);
    if (sent.current?.stamp !== stamp) {
      sent.current = { stamp, values: now, send: await sendingOf(id, now) };
    }
    const answer = await sent.current.send();
    if (!answer.ok) {
      if (!isUndecided(answer.error)) sent.current = null;
      throw refused(answer.error);
    }
    sent.current = null;
    const { stub, writeId, message } = answer.saved;
    const status = stub?.status ?? entry?.stub?.status ?? 'watched';
    const rating = stub ? stub.rating : (entry?.stub?.rating ?? null);
    finish(
      { what: 'logged', titleId: id, status, rating },
      message(nameOf(title)),
      [writeId],
      title,
      before,
    );
  }

  async function save(title: Chosen, different: boolean) {
    const first = sent.current;
    const status = keeping.current;
    if (first && title.source === 'library') {
      const isChanged =
        status !== null || first.saved || first.stamp !== stampOf(title.titleId, values);
      if (isChanged && (await settle(title, first))) return;
    }
    const before = title.source === 'library' ? added : await add(title, different);
    const id = title.source === 'library' ? title.titleId : (before as Added).titleId;

    if (status !== null) {
      const json = { stubs: [{ titleId: id, status }] };
      const answer = await write(json, (header) => api.stubs.$patch({ json, header }), id);
      if (!answer.ok) throw refused(answer.error);
      const [item] = answer.value.items;
      return finish(
        { what: 'wanted', titleId: id, status, rating: null },
        (status === 'want' ? m.said_wanted : m.said_started)({ name: nameOf(title) }),
        [item?.writeId ?? null],
        title,
        before,
      );
    }
    if (request.mode === 'edit') return correct(title, request.viewingId);
    await log(title, id, before);
  }

  function confirm(status: Kept | null) {
    if (!chosen) return;
    keeping.current = status;
    const today = zone && todayIn(zone, new Date());
    const problem = missingIn(chosen, values, today, status !== null);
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
    const first = sent.current;
    // Not watched after all, so the viewing that was not answered is not sent to find out.
    // Here and not in `save`, whose transition would keep the form open over its own closing.
    if (first && !first.saved && status !== null) {
      sent.current = null;
      setAdded(undefined);
      guard.leave();
      const name = nameOf(chosen);
      void abandon(first, name, added, m.maybe_logged_unwanted({ name }));
      return;
    }
    const stub = entry?.stub;
    const isEvery = status === null && values.season === 'every';
    // What is only sent again, as it was, has been asked about already.
    const isAgain = first?.stamp === stampOf(titleId, values);
    if (isEvery && !isReplacing && !isAgain && stub && replacesVerdict(stub, values)) {
      return setIsReplacing(true);
    }
    setIsReplacing(false);
    attempt(() => save(chosen, isDifferent));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter in a field of a title typed by hand chooses nothing for the owner.
    if (!isChoosing) confirm(null);
  }

  /** Every part of what the series has that would go, and what comes in its place. */
  function replacing() {
    const stub = entry?.stub;
    if (!stub) return m.replace_question();
    const gone = replacedBy(stub, values);
    return [
      m.replace_question(),
      gone.rating &&
        m.replace_rating({
          from: formatNumber(stub.rating as number),
          to: formatNumber(values.rating as number),
        }),
      gone.reasons &&
        (values.reasons.length === 0
          ? m.replace_reasons_removed({ reasons: listOfReasons(stub.reasons) })
          : m.replace_reasons({
              from: listOfReasons(stub.reasons),
              to: listOfReasons(values.reasons),
            })),
      gone.reaction && m.replace_note(),
    ]
      .filter(Boolean)
      .join(' ');
  }

  function haveSeen() {
    keeping.current = null;
    // The button goes, so the fields that take its place take the focus.
    wantsFocus.current = true;
    setIsSeen(true);
  }

  function remove() {
    if (request.mode !== 'edit' || !seen || !chosen) return;
    attempt(async () => {
      const json = { viewingId: request.viewingId, seen: { id: seen.id, version: seen.version } };
      const answer = await write(
        json,
        (header) => api.viewings.$delete({ json, header }),
        titleId,
        { removes: true },
      );
      if (!answer.ok) return refuse(answer.error);
      const status = entry?.stub?.status ?? 'watched';
      finish(
        { what: 'deleted', titleId, status, rating: seen.rating },
        m.said_deleted({ name: nameOf(chosen) }),
        [answer.value.writeId],
        chosen,
      );
    });
  }

  const action = request.mode === 'edit' ? m.save_changes() : m.log_viewing();

  return (
    <Sheet
      open={guard.open}
      // With nothing to lose yet, it is closed as it is.
      onOpenChange={isRead ? guard.onOpenChange : sheet.onOpenChange}
      title={headingOf(request)}
      closeLabel={m.close()}
      isTall={!isRead}
      {...(!isRead && {
        onTab: () => {
          hasTabbed.current = true;
        },
      })}
      {...(isRead && {
        initialFocus: () =>
          request.mode === 'add'
            ? (body.current?.querySelector<HTMLElement>('[name="title"]') ?? null)
            : firstField(body.current),
      })}
      {...(returnFocus && { returnFocus })}
    >
      {isRead ? (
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
                {!isChoosing && (
                  <div ref={arrivedFields} className={styles.viewing}>
                    <ViewingFields
                      values={values}
                      saved={initial}
                      set={set}
                      isSeries={kindOf(chosen) === 'series'}
                      isNew={request.mode !== 'edit'}
                      entry={entry}
                      kept={initial.date === 'kept' ? viewing : undefined}
                      today={zone && todayIn(zone, new Date())}
                      isUnfinished={!initial.finished}
                      missing={missing}
                    />
                    {offersWant && (
                      <div>
                        <Button
                          kind="quiet"
                          onClick={() => {
                            // The button goes, so what it goes back to takes the focus.
                            wantsSave.current = true;
                            setIsSeen(false);
                          }}
                        >
                          {m.not_watched_yet()}
                        </Button>
                      </div>
                    )}
                  </div>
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
          <Foot
            isPlain={!chosen && !guard.isAsking}
            isPending={isPending}
            failure={
              <>
                {failure && added && <p>{m.added_only({ name: added.name })}</p>}
                {failure?.message}
              </>
            }
          >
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
              <Unsaved
                onKeep={() => {
                  guard.keep();
                  lastFocus.current?.focus();
                }}
                onDiscard={guard.discard}
              />
            ) : isReplacing ? (
              <Question
                question={replacing()}
                keep={m.keep_editing()}
                act={m.replace_confirm()}
                onKeep={() => {
                  setIsReplacing(false);
                  lastFocus.current?.focus();
                }}
                onAct={() => {
                  if (chosen) attempt(() => save(chosen, isDifferent));
                  setIsReplacing(false);
                }}
              />
            ) : isChoosing && chosen ? (
              <div ref={arrivedKept} className={styles.kept}>
                <Button pending={isPending} onClick={() => confirm('want')}>
                  {m.save_for_later()}
                </Button>
                <div className={styles.choices}>
                  {kindOf(chosen) === 'series' && (
                    <div className={styles.side}>
                      <Button kind="quiet" pending={isPending} onClick={() => confirm('watching')}>
                        {m.start_watching()}
                      </Button>
                    </div>
                  )}
                  <div className={styles.side}>
                    <Button kind="quiet" onClick={haveSeen}>
                      {m.seen_it()}
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              chosen && (
                <Button
                  type="submit"
                  pending={isPending}
                  // The second half of a double press on "I've seen it" would land here.
                  onClick={(event) => event.detail > 1 && event.preventDefault()}
                >
                  {action}
                </Button>
              )
            )}
          </Foot>
        </form>
      ) : (
        wait
      )}
    </Sheet>
  );
}
