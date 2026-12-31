import type { Reason } from '#domain/reasons.ts';
import { formatDate, formatNumber, isolated } from '../../i18n/locale.ts';
import { m } from '../../paraglide/messages.js';
import type { ListedChange } from '../../server/settings.ts';
import { listOfReasons } from '../reason-words.ts';

/** What was changed in one go, and is undone in one go. */
export type ListedWrite = {
  /** Any of its changes, which is enough to undo them all. */
  changeId: string;
  changes: readonly ListedChange[];
  at: Date;
  isUndone: boolean;
};

type ChangeTo<Entity extends ListedChange['entity']> = Extract<ListedChange, { entity: Entity }>;
type RecordOf<Entity extends ListedChange['entity']> = NonNullable<ChangeTo<Entity>['after']>;

/**
 * Puts the changes of each write together, newest write first. Two apps can write at once, so
 * those of one need not follow each other. The last write may go on in the next page, and is
 * then left out until that is here, or it would say only a part of what happened.
 */
export function writesIn(changes: readonly ListedChange[], hasMore: boolean): ListedWrite[] {
  const byWrite = new Map<string, ListedChange[]>();
  for (const change of changes) {
    const key = change.writeId ?? change.id;
    byWrite.set(key, [...(byWrite.get(key) ?? []), change]);
  }
  const writes = [...byWrite.values()].flatMap((ofOne) => {
    const [newest] = ofOne;
    if (!newest) return [];
    return {
      changeId: newest.id,
      changes: ofOne.toReversed(),
      at: new Date(newest.createdAt),
      isUndone: newest.undoneAt !== null,
    };
  });
  const isLastCut =
    hasMore && writes.length > 1 && writes.at(-1)?.changes.includes(changes.at(-1) as ListedChange);
  return isLastCut ? writes.slice(0, -1) : writes;
}

/** A name or a rule, in quotation marks and apart from the words around it. */
export const quoted = (text: string) => isolated(`“${text}”`);

const marks = {
  want: m.did_mark_want,
  watching: m.did_mark_watching,
  watched: m.did_mark_watched,
  paused: m.did_mark_paused,
  dropped: m.did_mark_dropped,
};

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

const rated = (rating: number) => m.did_rate({ rating: formatNumber(rating) });

function ratingWords(before: number | null, after: number | null): string[] {
  if (before === after) return [];
  if (before === null) return after === null ? [] : [rated(after)];
  return [
    after === null
      ? m.did_remove_rating({ before: formatNumber(before) })
      : m.did_change_rating({ before: formatNumber(before), after: formatNumber(after) }),
  ];
}

function reactionWords(before: string | null, after: string | null): string[] {
  if (before === after) return [];
  if (before === null) return [m.did_write_reaction()];
  return [after === null ? m.did_remove_reaction() : m.did_change_reaction()];
}

type Dates = RecordOf<'stub'>['localSeasonDates'];

/** What the app read before it was updated has no reasons, which means none. */
function reasonWords(before: readonly Reason[], after: readonly Reason[] = []): string[] {
  if (isSame(before, after)) return [];
  return [
    after.length === 0
      ? m.did_remove_reasons({ reasons: listOfReasons(before) })
      : m.did_change_reasons({ reasons: listOfReasons(after) }),
  ];
}

function titleWords({ before, after, operation }: ChangeTo<'title'>): string[] {
  if (operation === 'find_record') return [m.did_find_record()];
  if (!before) return [m.did_add_title()];
  if (!after) return [m.did_remove_title()];
  if (before.name !== after.name) return [m.did_rename_title({ before: isolated(before.name) })];
  const [was, is] = [cataloguesIn(before.source), cataloguesIn(after.source)];
  const added = is.filter((name) => !was.includes(name));
  if (added.length > 0) {
    const isWikidata = added.every((name) => name === 'wikidata');
    return [isWikidata ? m.did_find_record() : m.did_add_details()];
  }
  return [was.some((name) => !is.includes(name)) ? m.did_remove_details() : m.did_change_title()];
}

/** Those that a title's `source` names, of which one typed by hand has none. */
const cataloguesIn = (source = 'manual') => source.split('+').filter((name) => name !== 'manual');

/** Of each season, if its date of the owner's was set, changed or cleared. */
function seasonDateWords(before: Dates = [], after: Dates = []): string[] {
  const was = new Map(before.map(({ season, date }) => [season, date]));
  const is = new Map(after.map(({ season, date }) => [season, date]));
  return [...new Set([...was.keys(), ...is.keys()])]
    .filter((season) => was.get(season) !== is.get(season))
    .sort((one, other) => one - other)
    .map((season) => {
      const date = is.get(season);
      const number = formatNumber(season);
      return date
        ? m.did_set_season_date({ season: number, date: formatDate(date, 'day') })
        : m.did_clear_season_date({ season: number });
    });
}

/** Joining and leaving the watchlist are told by the status, so only a move is told here. */
const isMoved = (before: RecordOf<'stub'> | null, after: RecordOf<'stub'>) =>
  before?.status === 'want' &&
  after.status === 'want' &&
  // Changes read before the app was updated have no places.
  (before.watchlistPosition ?? null) !== (after.watchlistPosition ?? null);

function stubWords({ before, after }: ChangeTo<'stub'>): string[] {
  if (!after) return [m.did_remove_stub()];
  return [
    ...(before?.status === after.status ? [] : [marks[after.status]()]),
    ...ratingWords(before?.rating ?? null, after.rating),
    ...reactionWords(before?.reaction ?? null, after.reaction),
    ...reasonWords(before?.reasons ?? [], after.reasons),
    ...((before?.whereWatched ?? null) === after.whereWatched ? [] : [m.did_change_where()]),
    ...(isSame(before?.tags ?? [], after.tags) ? [] : [m.did_change_tags()]),
    ...((before?.colour ?? null) === after.colour ? [] : [m.did_change_colour()]),
    ...seasonDateWords(before?.localSeasonDates, after.localSeasonDates),
    ...(isMoved(before, after) ? [m.did_move_watchlist()] : []),
  ];
}

function loggedWords(viewing: RecordOf<'viewing'>): string[] {
  const { seasonNumber, watchedOn, datePrecision, completed, rating, reaction } = viewing;
  const logged = () => {
    if (seasonNumber === null) return m.did_log();
    return seasonNumber === 0
      ? m.did_log_specials()
      : m.did_log_season({ season: formatNumber(seasonNumber) });
  };
  const watched = () => {
    if (watchedOn === null) return [];
    const day = formatDate(watchedOn, datePrecision);
    return [datePrecision === 'day' ? m.did_watch_on({ day }) : m.did_watch_in({ period: day })];
  };
  return [
    logged(),
    ...watched(),
    ...(completed ? [] : [m.did_not_finish()]),
    ...ratingWords(null, rating),
    ...reactionWords(null, reaction),
    ...reasonWords([], viewing.reasons),
  ];
}

function viewingWords(changes: readonly ChangeTo<'viewing'>[]): string[] {
  const logged = changes.flatMap(({ before, after }) => (after && !before ? after : []));
  const removed = changes.filter(({ after }) => !after).length;
  const [first] = logged;
  return [
    ...(first && logged.length === 1 ? loggedWords(first) : []),
    ...(logged.length > 1 ? [m.did_log_many({ count: logged.length })] : []),
    ...(removed === 1 ? [m.did_remove_viewing()] : []),
    ...(removed > 1 ? [m.did_remove_many({ count: removed })] : []),
    ...(changes.some(({ before, after }) => before && after) ? [m.did_change_viewing()] : []),
  ];
}

const answers = {
  open: m.did_reopen_suggestion,
  accepted: m.did_take_suggestion,
  dismissed: m.did_dismiss_suggestion,
  already_seen: m.did_see_suggestion,
};

function suggestionWords({ before, after }: ChangeTo<'suggestion'>): string[] {
  if (!after) return [m.did_remove_suggestion()];
  if (!before) return [m.did_suggest()];
  return [before.outcome === after.outcome ? m.did_change_suggestion() : answers[after.outcome]()];
}

function ruleWords({ before, after }: ChangeTo<'taste_rule'>): string[] {
  if (!after) return before ? [m.did_remove_rule({ rule: quoted(before.text) })] : [];
  const rule = quoted(after.text);
  const isAvoid = after.kind === 'avoid';
  if (!before) return [isAvoid ? m.did_add_avoid({ rule }) : m.did_add_prefer({ rule })];
  return [
    ...(before.text === after.text && before.kind === after.kind
      ? []
      : [isAvoid ? m.did_change_avoid({ rule }) : m.did_change_prefer({ rule })]),
    ...(before.active === after.active
      ? []
      : [after.active ? m.did_turn_on_rule({ rule }) : m.did_turn_off_rule({ rule })]),
  ];
}

/** What a write did to one title, or to one taste rule. */
export type Part = {
  id: string;
  /** The name of the title, or what else it was. */
  name: string;
  isTitle: boolean;
  /** A sentence for each thing that was done. */
  did: string[];
};

function wordsFor(changes: readonly ListedChange[]): string[] {
  const of = <Entity extends ListedChange['entity']>(entity: Entity) =>
    changes.filter((change): change is ChangeTo<Entity> => change.entity === entity);
  const words = [
    ...viewingWords(of('viewing')),
    ...of('title').flatMap(titleWords),
    ...of('stub').flatMap(stubWords),
    ...of('suggestion').flatMap(suggestionWords),
    ...of('taste_rule').flatMap(ruleWords),
  ];
  // A film's first viewing also gives the stub its rating, which need not be said twice.
  const said = [...new Set(words)];
  return said.length > 0 ? said : [m.did_something()];
}

/** A write can be to many titles at once, and says what it did to each. */
export function partsOf({ changes }: ListedWrite): Part[] {
  const byTitle = new Map<string, ListedChange[]>();
  for (const change of changes) {
    const id = change.title?.titleId ?? (change.entity === 'taste_rule' ? change.id : 'gone');
    byTitle.set(id, [...(byTitle.get(id) ?? []), change]);
  }
  return [...byTitle].map(([id, ofOne]) => {
    const title = ofOne[0]?.title ?? null;
    const isRule = ofOne[0]?.entity === 'taste_rule';
    return {
      id,
      name: title?.name ?? (isRule ? m.change_of_rule() : m.change_of_unknown()),
      isTitle: title !== null,
      did: wordsFor(ofOne),
    };
  });
}

/** An undo is a write as well, told by what it put back. */
export const isUndo = ({ changes }: ListedWrite) =>
  changes.some(({ operation }) => operation === 'undo_change');
