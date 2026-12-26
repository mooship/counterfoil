import type { QueryClient } from '@tanstack/react-query';
import type { api } from '../server/api.ts';
import { type ListedStub, type TitleEntry, titleQuery } from '../server/queries.ts';
import type { Change } from './change.ts';
import { entryOf } from './pending.ts';

type Records = Extract<
  Awaited<ReturnType<Awaited<ReturnType<typeof api.viewings.$patch>>['json']>>,
  { records: unknown }
>['records'];
type Pages = { pages: { items: ListedStub[] }[] };
type Held = Partial<Pages> & { items?: ListedStub[] };

/** Which stubs each of the lists that are kept has. */
const lists: [string[], (stub: ListedStub['stub']) => boolean][] = [
  [['stubs'], () => true],
  [['stubs', 'want'], ({ status }) => status === 'want'],
  [['stubs', 'watching'], ({ status }) => status === 'watching'],
];

/**
 * Puts what the server says that a change made into what is on the screen and on the device. It
 * is read again after that, but the connection may be gone by then, and a change that has left
 * the queue must not vanish with it.
 */
export function patchLibrary(
  client: QueryClient,
  change: Change,
  { records }: { records: Records },
): void {
  const { kind, about, body } = change;
  // What an undo leaves is told only in part.
  if (kind === 'undo') return;
  const title = records.find(({ entity }) => entity === 'title')?.record as TitleEntry['title'];
  const stub = records.find(({ entity }) => entity === 'stub')?.record as TitleEntry['stub'];
  const viewings = records.flatMap((each) =>
    each.entity === 'viewing' ? [each.record as TitleEntry['viewings'][number]] : [],
  );
  const { queryKey } = titleQuery(title?.id ?? about.titleId);
  const isNew = kind === 'add' || kind === 'match';
  const known =
    client.getQueryData(queryKey) ??
    (isNew && title ? entryOf({ ...about, titleId: title.id }) : undefined);
  // As old as it was, so that it is still asked for again.
  const at = (key: readonly unknown[]) => ({
    updatedAt: client.getQueryState(key)?.dataUpdatedAt ?? 0,
  });
  if (known) {
    const changed = new Set([
      ...viewings.map(({ id }) => id),
      ...(kind === 'delete' ? [body.viewingId] : []),
    ]);
    const entry: TitleEntry = {
      ...known,
      ...(title && { title: { ...known.title, ...title } }),
      stub: stub ?? known.stub,
      viewings: [
        ...known.viewings.filter(({ id }) => !changed.has(id)),
        ...(kind === 'delete' ? [] : viewings),
      ],
    };
    client.setQueryData(queryKey, entry, at(queryKey));
  }
  if (!stub) return;

  for (const [key, has] of lists) {
    const patched = (items: ListedStub[], isFirst: boolean): ListedStub[] => {
      const there = items.some((item) => item.stub.id === stub.id);
      if (there) {
        return items
          .map((item) => (item.stub.id === stub.id ? { ...item, stub } : item))
          .filter((item) => item.stub.id !== stub.id || has(stub));
      }
      const entry = client.getQueryData(queryKey);
      if (!isFirst || !has(stub) || !entry) return items;
      const [viewing] = viewings;
      const listed = {
        ...{ title: entry.title, stub },
        lastWatchedOn: viewing?.watchedOn ?? null,
        lastWatchedPrecision: viewing?.datePrecision ?? 'unknown',
      } as ListedStub;
      return [listed, ...items];
    };
    const put = (held: Held | undefined): Held | undefined => {
      const all = held?.pages?.flatMap(({ items }) => items) ?? held?.items ?? [];
      const isThere = all.some((item) => item.stub.id === stub.id);
      if (held?.items) return { ...held, items: patched(held.items, !isThere) };
      if (!held?.pages) return held;
      const pages = held.pages.map((page, index) => ({
        ...page,
        items: patched(page.items, index === 0 && !isThere),
      }));
      return { ...held, pages };
    };
    client.setQueryData<Held>(key, put, at(key));
  }
}
