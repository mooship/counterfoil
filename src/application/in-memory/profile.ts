import type { Stub } from '#domain/stub.ts';
import { MAX_DISLIKED_RATING, MIN_LIKED_RATING } from '#domain/taste-profile.ts';
import type { Title } from '#domain/title.ts';
import type { Listed, ProfileLimits, ProfileRecords, TitleRef } from '../ports/taste.ts';
import { entriesIn, type InMemoryState, recordsOf } from './state.ts';

function refOf({ id, kind, name, year }: Title): TitleRef {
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

export function readProfile(state: InMemoryState, limits: ProfileLimits): ProfileRecords {
  const entries = entriesIn(state);
  const stubs = entries.flatMap(({ title, stub }) => (stub ? [{ title: refOf(title), stub }] : []));
  const stubsWhere = (
    holds: (stub: Stub) => boolean,
    keysOf: (stub: Stub) => readonly (number | string)[],
    limit: number,
  ) => {
    const found = stubs.filter(({ stub }) => holds(stub));
    const { total, items } = first(found, ({ stub }) => keysOf(stub), limit);
    const profiled = items.map(({ title, stub: { status, rating, reaction } }) => {
      return { title, status, rating, reaction };
    });
    return { total, items: profiled };
  };
  const viewings = entries.flatMap(({ title, viewings: own }) =>
    own
      .filter(({ watchedOn }) => watchedOn !== null)
      .map((viewing) => ({ title: refOf(title), viewing })),
  );
  const dismissals = entries.flatMap(({ title, suggestions }) =>
    suggestions
      .filter(({ outcome }) => outcome === 'dismissed')
      .map((suggestion) => ({ title: refOf(title), suggestion })),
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
    dropped: stubsWhere(
      ({ status }) => status === 'dropped',
      ({ updatedAt, id }) => [updatedAt.getTime(), id],
      limits.dropped,
    ),
    recentViewings: first(
      viewings,
      ({ viewing }) => [viewing.watchedOn ?? '', viewing.id],
      limits.recentViewings,
    ),
    rules: first(
      recordsOf(state, 'taste_rule').filter(({ active }) => active),
      ({ createdAt, id }) => [createdAt.getTime(), id],
      limits.rules,
    ),
    dismissals: first(
      dismissals,
      ({ suggestion }) => [suggestion.updatedAt.getTime(), suggestion.id],
      limits.dismissals,
    ),
  };
}
