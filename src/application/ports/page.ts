import { type Cursor, MAX_PAGE_SIZE } from '#domain/page.ts';

export type PageRequest = { limit: number; after?: Cursor | undefined };

export type Page<Item> = {
  items: Item[];
  /** Null on the last page. */
  next: Cursor | null;
};

export function pageSize({ limit }: PageRequest): number {
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_PAGE_SIZE);
}

/** Expects one item more than fits, if there is one, to know whether a page follows. */
export function toPage<Item>(
  found: readonly Item[],
  size: number,
  cursorOf: (item: Item) => Cursor,
): Page<Item> {
  const items = found.slice(0, size);
  const last = items.at(-1);
  return { items, next: last && found.length > size ? cursorOf(last) : null };
}
