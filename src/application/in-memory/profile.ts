import { recordIdOf } from '#domain/change.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import {
  MAX_DISLIKED_RATING,
  MIN_LIKED_RATING,
  PROFILE_TEXT_LIMIT,
} from '#domain/taste-profile.ts';
import type { Title } from '#domain/title.ts';
import { latestAnswer } from '#domain/title-history.ts';
import type { Viewing } from '#domain/viewing.ts';
import type { Listed, ProfileLimits, ProfileRecords, TitleRef } from '../ports/taste.ts';
import { entriesIn, type InMemoryState, recordsOf } from './state.ts';

export function refOf({ id, kind, name, year }: Title): TitleRef {
  return { titleId: id, kind, name, year };
}

/** The first of them, in the order that the keys give, each highest first. */
function first<Item>(
  all: readonly Item[],
  keysOf: (item: Item) => readonly (number | string)[],
  limit: number,
): Listed<Item> {
  const compare = (one: Item, other: Item) => {
    const others = keysOf(other);
    const place = keysOf(one).findIndex((key, index) => key !== others[index]);
    if (place === -1) return 0;
    return (keysOf(one)[place] ?? 0) > (others[place] ?? 0) ? -1 : 1;
  };
  return { total: all.length, items: [...all].sort(compare).slice(0, limit) };
}

type Dated = {
  title: TitleRef;
  titleRating: number | null;
  ratedAfterSeason: number | null;
  viewing: Viewing;
};

function recent({ total, items }: Listed<Dated>) {
  return {
    total,
    items: items.map(({ viewing, ...ofStub }) => {
      const { seasonNumber, watchedOn, datePrecision, completed, rating, reasons } = viewing;
      const when = { seasonNumber, watchedOn, datePrecision, completed };
      const said = { rating, reaction: kept(viewing.reaction), reasons };
      return { ...ofStub, viewing: { ...when, ...said } };
    }),
  };
}

function answered({ total, items }: Listed<{ title: TitleRef; suggestion: Suggestion }>) {
  return {
    total,
    items: items.map(({ title, suggestion: { id, updatedAt, reason, outcomeReason } }) => ({
      title,
      suggestion: { id, updatedAt, reason: kept(reason), outcomeReason: kept(outcomeReason) },
    })),
  };
}

/** Of the highest season, then the last date, then the newest, of those that have the fact. */
function latestWith(viewings: readonly Viewing[], has: (viewing: Viewing) => boolean) {
  const [latest] = first(
    viewings.filter(has),
    ({ seasonNumber, watchedOn, id }) => [seasonNumber ?? -1, watchedOn ?? '', id],
    1,
  ).items;
  return latest;
}

function latestRating(viewings: readonly Viewing[]) {
  const latest = latestWith(viewings, ({ rating }) => rating !== null);
  return { viewingRating: latest?.rating ?? null, ratedSeason: latest?.seasonNumber ?? null };
}

function latestReaction(viewings: readonly Viewing[]) {
  const latest = latestWith(viewings, ({ reaction }) => reaction !== null);
  return {
    viewingReaction: kept(latest?.reaction ?? null),
    reactionSeason: latest?.seasonNumber ?? null,
  };
}

function latestReasons(viewings: readonly Viewing[]) {
  const latest = latestWith(viewings, ({ reasons }) => reasons.length > 0);
  return {
    viewingReasons: latest?.reasons ?? [],
    reasonsSeason: latest?.seasonNumber ?? null,
    reasonsRating: latest?.rating ?? null,
  };
}

/** Who made the newest change to a record. Change IDs sort by time. */
function lastWriter({ changes }: InMemoryState, recordId: string) {
  const [last] = first(
    changes.filter((change) => recordIdOf(change) === recordId),
    ({ id }) => [id],
    1,
  ).items;
  if (!last) throw new Error('Every record was written by a change');
  return { actor: last.actor, clientName: last.clientName };
}

/** As much of a text as the port promises, which is one letter more than is given out. */
const kept = <Text extends string | null>(text: Text) =>
  (text === null ? null : [...String(text)].slice(0, PROFILE_TEXT_LIMIT + 1).join('')) as Text;

export function readProfile(state: InMemoryState, limits: ProfileLimits): ProfileRecords {
  const entries = entriesIn(state);
  const stubs = entries.flatMap(({ title, stub }) => (stub ? [{ title: refOf(title), stub }] : []));
  const viewingsOf = ({ titleId }: TitleRef) =>
    entries.find(({ title }) => title.id === titleId)?.viewings ?? [];
  const stubsWhere = (
    holds: (stub: Stub) => boolean,
    keysOf: (stub: Stub) => readonly (number | string)[],
    limit: number,
  ) => {
    const found = stubs.filter(({ stub }) => holds(stub));
    const { total, items } = first(found, ({ stub }) => keysOf(stub), limit);
    const profiled = items.map(({ title, stub }) => {
      const { status, rating, reaction, reasons, ratedAfterSeason } = stub;
      const rated = latestRating(viewingsOf(title));
      const said = { rating, ratedAfterSeason, reaction: kept(reaction), reasons };
      return { title, status, ...said, ...rated };
    });
    return { total, items: profiled };
  };
  const viewings = entries.flatMap(({ title, stub, viewings: own }) =>
    own
      .filter(({ watchedOn }) => watchedOn !== null)
      .map((viewing) => ({
        title: refOf(title),
        titleRating: stub?.rating ?? null,
        ratedAfterSeason: stub?.ratedAfterSeason ?? null,
        viewing,
      })),
  );
  const dismissals = entries.flatMap(({ title, suggestions }) => {
    const suggestion = latestAnswer(suggestions);
    return suggestion?.outcome === 'dismissed' ? [{ title: refOf(title), suggestion }] : [];
  });
  const dropped = stubsWhere(
    ({ status }) => status === 'dropped',
    ({ updatedAt, id }) => [updatedAt.getTime(), id],
    limits.dropped,
  );
  const rules = first(
    recordsOf(state, 'taste_rule').filter(({ active }) => active),
    ({ createdAt, id }) => [createdAt.getTime(), id],
    limits.rules,
  );
  return {
    liked: stubsWhere(
      ({ rating }) => rating !== null && rating >= MIN_LIKED_RATING,
      ({ rating, id }) => [rating ?? 0, id],
      limits.liked,
    ),
    disliked: stubsWhere(
      ({ rating }) => rating !== null && rating <= MAX_DISLIKED_RATING,
      ({ rating, id }) => [-(rating ?? 0), id],
      limits.disliked,
    ),
    dropped: {
      total: dropped.total,
      items: dropped.items.map((item) => ({
        ...item,
        ...latestReaction(viewingsOf(item.title)),
        ...latestReasons(viewingsOf(item.title)),
      })),
    },
    recentViewings: recent(
      first(
        viewings,
        ({ viewing }) => [viewing.watchedOn ?? '', viewing.id],
        limits.recentViewings,
      ),
    ),
    rules: {
      total: rules.total,
      items: rules.items.map(({ id, kind, text }) => {
        return { rule: { id, kind, text }, lastWrittenBy: lastWriter(state, id) };
      }),
    },
    dismissals: answered(
      first(
        dismissals,
        ({ suggestion }) => [suggestion.updatedAt.getTime(), suggestion.id],
        limits.dismissals,
      ),
    ),
  };
}
