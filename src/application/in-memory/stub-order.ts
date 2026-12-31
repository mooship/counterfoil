import type { Cursor } from '#domain/page.ts';
import { compareNames, type Named, type StubOrder, sortedBy } from '#domain/stub-order.ts';
import { positionOf } from '#domain/watchlist-place.ts';
import type { ListedStub } from '../ports/library.ts';
import { type Page, type PageRequest, pageSize, toPage } from '../ports/page.ts';
import { type InMemoryState, recordsOf } from './state.ts';

/** Where a stub stands. */
type Place = { sortedBy: Cursor['sortedBy']; named: Named; id: string };

/** Highest first and nothing last, with text above numbers, as the database has it. */
function compareSorted(one: Cursor['sortedBy'], other: Cursor['sortedBy']): number {
  if (one === other) return 0;
  if (one === null || other === null) return one === null ? 1 : -1;
  if (typeof one !== typeof other) return typeof one === 'string' ? -1 : 1;
  return one > other ? -1 : 1;
}

function compare(one: Place, other: Place): number {
  return (
    compareSorted(one.sortedBy, other.sortedBy) ||
    compareNames(one.named, other.named) ||
    (one.id === other.id ? 0 : one.id < other.id ? -1 : 1)
  );
}

/** The watchlist: lowest place first, then by the ID of the stub. */
export function watchlistOf(items: readonly ListedStub[]): ListedStub[] {
  return [...items].sort(
    (one, other) =>
      positionOf(one.stub) - positionOf(other.stub) || (one.stub.id < other.stub.id ? -1 : 1),
  );
}

export function watchlistPageOf(
  items: readonly ListedStub[],
  request: PageRequest,
): Page<ListedStub> {
  const { after } = request;
  const last = typeof after?.sortedBy === 'number' ? after : undefined;
  const following = watchlistOf(items).filter(({ stub }) => {
    if (!last) return true;
    const behind = positionOf(stub) - Number(last.sortedBy);
    return behind > 0 || (behind === 0 && stub.id > last.id);
  });
  return toPage(following, pageSize(request), ({ stub }) => ({
    sortedBy: positionOf(stub),
    id: stub.id,
  }));
}

export function orderedPageOf(
  state: InMemoryState,
  items: readonly ListedStub[],
  order: StubOrder,
  request: PageRequest,
): Page<ListedStub> {
  const placeOf = ({ title, stub, lastWatchedOn }: ListedStub): Place => ({
    sortedBy: sortedBy(order, { rating: stub.rating, lastWatchedOn }),
    named: title,
    id: stub.id,
  });
  const { after } = request;
  const stubId = recordsOf(state, 'stub').find(({ id }) => id === after?.id)?.titleId;
  // Unknown only if the stub of the cursor has gone.
  const last = recordsOf(state, 'title').find(({ id }) => id === stubId);
  const isAfter = (item: ListedStub) => {
    if (!after) return true;
    const place = placeOf(item);
    const bySorted = compareSorted(place.sortedBy, after.sortedBy);
    if (bySorted !== 0 || !last) return bySorted >= 0;
    return compare(place, { ...after, named: last }) > 0;
  };
  const following = items
    .filter(isAfter)
    .sort((one, other) => compare(placeOf(one), placeOf(other)));
  return toPage(following, pageSize(request), (item) => {
    const { sortedBy: value, id } = placeOf(item);
    return { sortedBy: value, id };
  });
}
