import {
  useInfiniteQuery,
  usePrefetchInfiniteQuery,
  usePrefetchQuery,
  useQuery,
  useSuspenseInfiniteQuery,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { useState } from 'react';
import type { StubOrder } from '#domain/stub-order.ts';
import type { TitleKind } from '#domain/title.ts';
import {
  activeQuery,
  gaveUpQuery,
  itemsOf,
  type ListedStub,
  watchedQuery,
} from '../server/queries.ts';

/** What the sections are of: a kind, and the order of what was watched. */
export type View = { kind: TitleKind | undefined; order: StubOrder };

const stubId = ({ stub }: ListedStub) => stub.id;

/**
 * Whether another view than the shown one is wanted and has arrived. Until then the shown one
 * stays, and with it where the list was.
 */
function useNextView(wanted: View, shown: View) {
  const isChanging = wanted.kind !== shown.kind || wanted.order !== shown.order;
  const active = useQuery({ ...activeQuery(wanted.kind), enabled: isChanging });
  const watched = useInfiniteQuery({
    ...watchedQuery(wanted.kind, wanted.order),
    enabled: isChanging,
  });
  const isToItsEnd = watched.data !== undefined && !watched.hasNextPage;
  const gaveUp = useInfiniteQuery({
    ...gaveUpQuery(wanted.kind),
    enabled: isChanging && isToItsEnd,
  });
  const needed = [active, watched, ...(isToItsEnd ? [gaveUp] : [])];
  const failed = needed.filter((query) => query.isError && query.data === undefined);
  return {
    isReady: isChanging && needed.every((query) => query.data !== undefined),
    hasFailed: isChanging && failed.length > 0,
    retry: () => {
      for (const query of failed) query.refetch();
    },
  };
}

export function useSections(wanted: View) {
  const [shown, setShown] = useState(wanted);
  // Both at once, as the first of the two below would otherwise hold the second back.
  usePrefetchQuery(activeQuery(shown.kind));
  usePrefetchInfiniteQuery(watchedQuery(shown.kind, shown.order));
  const active = useSuspenseQuery(activeQuery(shown.kind));
  const watched = useSuspenseInfiniteQuery(watchedQuery(shown.kind, shown.order));
  // Asked for once nothing is to come above it, so that nothing on the screen moves down.
  const gaveUp = useInfiniteQuery({
    ...gaveUpQuery(shown.kind),
    enabled: !watched.hasNextPage,
  });
  const next = useNextView(wanted, shown);
  if (next.isReady) setShown(wanted);

  const { items } = active.data;
  const being = (status: string) => items.filter(({ stub }) => stub.status === status);
  const sections = {
    watching: being('watching').filter(({ isUpToDate }) => !isUpToDate),
    upToDate: being('watching').filter(({ isUpToDate }) => isUpToDate),
    paused: being('paused'),
    watched: itemsOf(watched.data, stubId),
    gaveUp: watched.hasNextPage ? [] : itemsOf(gaveUp.data, stubId),
  };

  return {
    shown,
    sections,
    items: Object.values(sections).flat(),
    hasMore: watched.hasNextPage || gaveUp.data === undefined || gaveUp.hasNextPage,
    more: {
      hasMore: watched.hasNextPage || gaveUp.hasNextPage || gaveUp.isError,
      isLoading: watched.isFetching || gaveUp.isFetching,
      hasFailed: watched.isFetchNextPageError || gaveUp.isError,
      onLoad: () => {
        if (watched.hasNextPage) watched.fetchNextPage({ cancelRefetch: false });
        else if (gaveUp.hasNextPage) gaveUp.fetchNextPage({ cancelRefetch: false });
        else gaveUp.refetch();
      },
    },
    isStale: active.isRefetchError || watched.isRefetchError,
    refetch: () => {
      active.refetch();
      watched.refetch();
    },
    hasFailed: next.hasFailed,
    retry: next.retry,
  };
}
