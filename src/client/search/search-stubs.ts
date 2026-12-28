import type { Stub } from '#domain/stub.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import { hasAttributes, searchIndexOf, wordMatcher } from '#domain/stub-match.ts';
import type { Title } from '#domain/title.ts';

/*
 * Searches stubs that are already on the device, by the rule the server follows. It does not
 * ask where they came from. Only the reactions of single viewings are missing here, which a
 * list of stubs does not carry, so the server's answer can hold more.
 */

export type Searchable = {
  title: Pick<
    Title,
    'kind' | 'name' | 'originalName' | 'alternativeNames' | 'genres' | 'originalLanguage'
  >;
  stub: Pick<Stub, 'id' | 'status' | 'rating' | 'reaction' | 'reasons' | 'tags'>;
  lastWatchedOn: string | null;
};

/** Made once for each stub, as folding its words is nearly all of the work of a search. */
const indexes = new WeakMap<Searchable, string>();

function indexOf(item: Searchable): string {
  let index = indexes.get(item);
  if (index === undefined) {
    const { title, stub } = item;
    const names = [title.name, title.originalName, ...title.alternativeNames];
    index = searchIndexOf([...names, stub.reaction, ...stub.tags]);
    indexes.set(item, index);
  }
  return index;
}

/** Whether a stub's words have been made ready to search. */
export const isPrepared = (item: Searchable): boolean => indexes.has(item);

/**
 * Makes stubs ready as they arrive, so that the first letter typed only has to look. A stub
 * that was missed is made ready when it is searched.
 */
export function prepareStubs(items: readonly Searchable[]): void {
  for (const item of items) indexOf(item);
}

export function searchStubs<Item extends Searchable>(
  items: readonly Item[],
  filter: Omit<StubFilter, 'watchedFrom' | 'watchedTo'>,
): Item[] {
  const matches = wordMatcher(filter.text);
  return items.filter(
    (item) => hasAttributes(item.title, item.stub, filter) && matches(indexOf(item)),
  );
}

const before = (one: string, other: string) => (one > other ? -1 : one < other ? 1 : 0);

/** Each stub once, as the server orders them: newest viewing first, then the newest stub. */
export function unite<Item extends Searchable>(...lists: (readonly Item[])[]): Item[] {
  const byStub = new Map(lists.flat().map((item) => [item.stub.id, item]));
  return [...byStub.values()].sort(
    (one, other) =>
      before(one.lastWatchedOn ?? '', other.lastWatchedOn ?? '') ||
      before(one.stub.id, other.stub.id),
  );
}
