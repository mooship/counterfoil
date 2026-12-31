/*
 * The main lists as made from the whole library, for one that was never loaded and cannot be
 * without a connection. In the server's own orders, which the domain has.
 */

import { nameSortKey, STUB_ORDERS, type StubOrder, sortedBy } from '#domain/stub-order.ts';
import type { TitleKind } from '#domain/title.ts';
import { positionOf } from '#domain/watchlist-place.ts';
import { unite } from '../search/search-stubs.ts';
import { type ListedStub, WATCHLIST_KEY } from '../server/queries.ts';

const KINDS = [undefined, 'film', 'series'] as const;

/** As the server has it, where a time is still the text that it was sent as. */
const place = ({ stub }: ListedStub) =>
  positionOf({ ...stub, createdAt: new Date(stub.createdAt) });

/** Highest first and none last; a date is higher than a rating. Then by name. */
function inOrder(order: StubOrder) {
  const rank = (value: string | number | null) =>
    typeof value === 'string' ? 2 : value === null ? 0 : 1;
  return (one: ListedStub, other: ListedStub) => {
    const [a = null, b = null] = [one, other].map(({ stub, lastWatchedOn }) =>
      sortedBy(order, { rating: stub.rating, lastWatchedOn }),
    );
    return (
      rank(b) - rank(a) ||
      (a !== null && b !== null && a !== b ? (a > b ? -1 : 1) : 0) ||
      // Not `compareNames`, which would add to the first load for a tie that differs beyond U+FFFF.
      (nameSortKey(one.title) < nameSortKey(other.title) ? -1 : 1)
    );
  };
}

/** Each list by its key, with what of the whole library belongs in it. */
export function listsOf(whole: readonly ListedStub[]): [readonly unknown[], ListedStub[]][] {
  const having = (statuses: string[], kind: TitleKind | undefined) =>
    unite(
      whole.filter(
        ({ title, stub }) =>
          statuses.includes(stub.status) && (kind === undefined || title.kind === kind),
      ),
    );
  const wanted = having(['want'], undefined).sort(
    (one, other) => place(one) - place(other) || (one.stub.id < other.stub.id ? -1 : 1),
  );
  return [
    [WATCHLIST_KEY, wanted],
    ...KINDS.flatMap((kind): [readonly unknown[], ListedStub[]][] => {
      const of = kind ?? 'all';
      return [
        [['stubs', 'active', of], having(['watching', 'paused'], kind)],
        [['stubs', 'gave-up', of], having(['dropped'], kind).sort(inOrder('latest'))],
        ...STUB_ORDERS.map((order): [readonly unknown[], ListedStub[]] => [
          ['stubs', 'watched', of, order],
          having(['watched'], kind).sort(inOrder(order)),
        ]),
      ];
    }),
  ];
}
