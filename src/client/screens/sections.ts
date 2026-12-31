import {
  useInfiniteQuery,
  usePrefetchInfiniteQuery,
  useSuspenseInfiniteQuery,
} from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { StubOrder } from '#domain/stub-order.ts';
import type { TitleKind } from '#domain/title.ts';
import { SLOW_AFTER } from '../frame/use-fetched.ts';
import { useSettled } from '../frame/use-settled.ts';
import { useStill } from '../frame/use-still.ts';
import {
  activeQuery,
  gaveUpQuery,
  isToWatchOn,
  itemsOf,
  type ListedStub,
  watchedQuery,
} from '../server/queries.ts';

/** What the sections are of: a kind, and the order of what was watched. */
export type View = { kind: TitleKind | undefined; order: StubOrder };

const stubId = ({ stub }: ListedStub) => stub.id;

/** What has become of a change to another view, as far as the screen says it. */
export type Change = { isSlow: boolean; hasFailed: boolean; retry: () => void };

/**
 * Whether another view than the shown one is wanted and has arrived. Until then the shown one
 * stays, and with it where the list was. What was kept from before is asked for again, as a
 * write may have made it out of date, and it must not change under whoever reads it.
 */
function useNextView(wanted: View, shown: View): Change & { isReady: boolean } {
  const isOtherKind = wanted.kind !== shown.kind;
  const isChanging = isOtherKind || wanted.order !== shown.order;
  const active = useInfiniteQuery({ ...activeQuery(wanted.kind), enabled: isOtherKind });
  const watched = useInfiniteQuery({
    ...watchedQuery(wanted.kind, wanted.order),
    enabled: isChanging,
  });
  const isToItsEnd = watched.data !== undefined && !watched.hasNextPage;
  const gaveUp = useInfiniteQuery({
    ...gaveUpQuery(wanted.kind),
    enabled: isOtherKind && isToItsEnd,
  });
  // A change of order alone asks for nothing but what is sorted.
  const needed = [
    watched,
    ...(isOtherKind ? [active] : []),
    ...(isOtherKind && isToItsEnd ? [gaveUp] : []),
  ];
  // Without a network a query waits, and says nothing of having failed.
  const failed = needed.filter(({ data, fetchStatus, isError }) =>
    fetchStatus === 'paused' ? data === undefined : fetchStatus === 'idle' && isError,
  );
  const isReady =
    isChanging &&
    needed.every(
      ({ data, fetchStatus, isError }) =>
        data !== undefined && fetchStatus !== 'fetching' && !isError,
    );
  const hasFailed = isChanging && failed.length > 0;
  const waiting = isChanging && !isReady && !hasFailed ? `${wanted.kind} ${wanted.order}` : '';
  const isSlow = useSettled(waiting, SLOW_AFTER) === waiting && waiting !== '';
  return {
    isReady,
    isSlow,
    hasFailed,
    retry: () => {
      for (const query of failed) query.refetch();
    },
  };
}

export function useSections(wanted: View) {
  const [shown, setShown] = useState(wanted);
  // Both at once, as the first of the two below would otherwise hold the second back.
  usePrefetchInfiniteQuery(activeQuery(shown.kind));
  usePrefetchInfiniteQuery(watchedQuery(shown.kind, shown.order));
  const active = useSuspenseInfiniteQuery(activeQuery(shown.kind));
  const watched = useSuspenseInfiniteQuery(watchedQuery(shown.kind, shown.order));
  // The rest of a long one is read by itself, unless that fails. An effect, as it goes on from
  // what the server has said.
  const isWhole = !active.hasNextPage;
  const isReadingOn = !isWhole && active.fetchStatus === 'idle' && !active.isFetchNextPageError;
  useEffect(() => {
    if (isReadingOn) active.fetchNextPage({ cancelRefetch: false });
  });
  // Asking again can find more pages than before. What was last whole stays until the new one is,
  // or the sections below the first would leave the screen and come back.
  const [whole, setWhole] = useState<{ kind: TitleKind | undefined; data: typeof active.data }>();
  if (isWhole && (whole?.data !== active.data || whole?.kind !== shown.kind))
    setWhole({ kind: shown.kind, data: active.data });
  const held = !isWhole && whole && whole.kind === shown.kind ? whole.data : undefined;
  // What is drawn from the device as the app opens stays put until the owner moves.
  const copy = useStill([active.data, watched.data], active.dataUpdatedAt === 0);
  // One by one, or the sections would be made anew for every letter that is typed.
  const activeData = copy.still?.[0] ?? held ?? active.data;
  const watchedData = copy.still?.[1] ?? watched.data;
  const isDrawnWhole = isWhole || held !== undefined || copy.still !== undefined;
  // Asked for once nothing is to come above it, so that nothing on the screen moves down.
  const gaveUp = useInfiniteQuery({
    ...gaveUpQuery(shown.kind),
    enabled: isDrawnWhole && !watched.hasNextPage,
  });
  const next = useNextView(wanted, shown);
  if (next.isReady) setShown(wanted);

  // Worked out here and not within the sections, or the compiler would make those anew whenever
  // anything about a query is, and a letter that is typed would draw all of a long library again.
  const inProgress = itemsOf(activeData, stubId);
  const seen = itemsOf(watchedData, stubId);
  const leftOff = itemsOf(gaveUp.data, stubId);
  const isAllSeenThere = !watched.hasNextPage;
  // Only the first section is there until all that comes above the others is, so that none moves.
  const sections = {
    watching: inProgress.filter(isToWatchOn),
    upToDate: isDrawnWhole
      ? inProgress.filter((item) => item.stub.status === 'watching' && !isToWatchOn(item))
      : [],
    paused: isDrawnWhole ? inProgress.filter(({ stub }) => stub.status === 'paused') : [],
    watched: isDrawnWhole ? seen : [],
    gaveUp: isDrawnWhole && isAllSeenThere ? leftOff : [],
  };

  const items = Object.values(sections).flat();

  return {
    shown,
    /** Lets what has arrived be drawn, where it is being held back. */
    update: copy.release,
    sections,
    items,
    /** All that is on the device to search, which includes what is not drawn yet. */
    loaded: isDrawnWhole ? items : [...inProgress, ...seen, ...leftOff],
    isWhole: isDrawnWhole,
    hasMore:
      !isDrawnWhole || watched.hasNextPage || gaveUp.data === undefined || gaveUp.hasNextPage,
    more: isDrawnWhole
      ? {
          hasMore: watched.hasNextPage || gaveUp.hasNextPage || gaveUp.isError,
          isLoading: watched.isFetching || gaveUp.isFetching,
          hasFailed: watched.isFetchNextPageError || gaveUp.isError,
          isComing: watched.isFetchingNextPage || gaveUp.isFetchingNextPage,
          onLoad: () => {
            if (watched.hasNextPage) watched.fetchNextPage({ cancelRefetch: false });
            else if (gaveUp.hasNextPage) gaveUp.fetchNextPage({ cancelRefetch: false });
            else gaveUp.refetch();
          },
        }
      : {
          hasMore: active.isFetchNextPageError,
          isLoading: active.isFetching,
          hasFailed: active.isFetchNextPageError,
          // The rest is read by itself, unless that fails.
          isComing: !active.isFetchNextPageError,
          onLoad: () => active.fetchNextPage({ cancelRefetch: false }),
        },
    // A later page that fails behind a held list is a failed refresh of it.
    isStale:
      active.isRefetchError ||
      watched.isRefetchError ||
      (held !== undefined && active.isFetchNextPageError),
    refetch: () => {
      active.refetch();
      watched.refetch();
    },
    change: { isSlow: next.isSlow, hasFailed: next.hasFailed, retry: next.retry },
  };
}
