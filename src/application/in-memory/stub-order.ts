import type { Cursor } from '#domain/page.ts';
import { compareNames, type StubOrder, sortedBy } from '#domain/stub-order.ts';
import type { ListedStub } from '../ports/library.ts';
import { type Page, type PageRequest, pageSize, toPage } from '../ports/page.ts';
import { type InMemoryState, recordsOf } from './state.ts';

/** Where a stub stands. The name is unknown only of a cursor whose stub has gone. */
type Place = { sortedBy: Cursor['sortedBy']; name: string | null; id: string };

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
    compareNames(one.name ?? '', other.name ?? '') ||
    (one.id === other.id ? 0 : one.id < other.id ? -1 : 1)
  );
}

export function orderedPageOf(
  state: InMemoryState,
  items: readonly ListedStub[],
  order: StubOrder,
  request: PageRequest,
): Page<ListedStub> {
  const placeOf = ({ title, stub, lastWatchedOn }: ListedStub): Place => ({
    sortedBy: sortedBy(order, { rating: stub.rating, lastWatchedOn }),
    name: title.name,
    id: stub.id,
  });
  const { after } = request;
  const stubId = recordsOf(state, 'stub').find(({ id }) => id === after?.id)?.titleId;
  const last = recordsOf(state, 'title').find(({ id }) => id === stubId)?.name ?? null;
  const isAfter = (item: ListedStub) => {
    if (!after) return true;
    const place = placeOf(item);
    const bySorted = compareSorted(place.sortedBy, after.sortedBy);
    if (bySorted !== 0 || last === null) return bySorted >= 0;
    return compare(place, { ...after, name: last }) > 0;
  };
  const following = items
    .filter(isAfter)
    .sort((one, other) => compare(placeOf(one), placeOf(other)));
  return toPage(following, pageSize(request), (item) => {
    const { sortedBy: value, id } = placeOf(item);
    return { sortedBy: value, id };
  });
}
