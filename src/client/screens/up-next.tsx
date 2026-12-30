import { useInfiniteQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { ShowMore } from '../components/show-more.tsx';
import { BlankStub } from '../components/stub.tsx';
import { useHeld } from '../frame/use-held.ts';
import { useSheet } from '../frame/use-sheet.ts';
import { m } from '../paraglide/messages.js';
import { itemsOf, type ListedStub } from '../server/queries.ts';
import { newSeasonsQuery, suggestionsQuery, watchlistQuery } from '../server/up-next-queries.ts';
import { StaleNotice } from '../states/states.tsx';
import { NewSeasons } from './new-seasons.tsx';
import { StubList } from './stub-list.tsx';
import { Suggested } from './suggested.tsx';
import * as styles from './up-next.css.ts';
import { type List, Part } from './up-next-part.tsx';
import { WatchlistOrder } from './watchlist-order.tsx';

/** More than this and what Claude suggested is many screens down on a phone. */
const FIRST_SHOWN = 6;

function Watchlist({ list }: { list: List<ListedStub> }) {
  const items = itemsOf(list.data, ({ stub }) => stub.id);
  const [isAll, setAll] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const shown = isAll ? items : items.slice(0, FIRST_SHOWN);
  const isCut = shown.length < items.length;
  const ordering = useSheet('watchlist-order');

  return (
    <Part
      heading={m.watchlist_heading()}
      list={list}
      waiting="list"
      foot={
        <ShowMore
          place={place}
          rows="article a"
          label={m.show_earlier()}
          loadingLabel={m.loading()}
          list={{
            ...list,
            hasNextPage: isCut || list.hasNextPage,
            // Those that are here are shown first, and only then more asked for.
            fetchNextPage: () => {
              setAll(true);
              if (!isCut) list.fetchNextPage();
            },
          }}
        />
      }
    >
      {items.length === 0 ? (
        <div className={styles.blank}>
          <BlankStub>
            <p>{m.watchlist_none()}</p>
          </BlankStub>
        </div>
      ) : (
        <>
          {(items.length > 1 || list.hasNextPage) && (
            <div>
              <Button kind="quiet" onClick={() => ordering.onOpenChange(true)}>
                {m.change_order()}
              </Button>
            </div>
          )}
          <div ref={place}>
            <StubList items={shown} layout="grid" headingLevel={3} hidesStatus marksNext />
          </div>
        </>
      )}
      <WatchlistOrder sheet={ordering} />
    </Part>
  );
}

export function UpNextScreen() {
  const seasons = useInfiniteQuery(newSeasonsQuery);
  const watchlist = useInfiniteQuery(watchlistQuery);
  const suggestions = useInfiniteQuery(suggestionsQuery);
  const all = [seasons, watchlist, suggestions];
  // New seasons are above the rest, which they would push down if they came after it.
  const isHeld = useHeld(seasons.isPending);

  return (
    <div className={styles.screen}>
      <StaleNotice
        isStale={all.some((list) => list.isRefetchError)}
        onRetry={() => {
          for (const list of all) if (list.isRefetchError) list.refetch();
        }}
      />
      <NewSeasons list={seasons} />
      {!isHeld && (
        <>
          <Watchlist list={watchlist} />
          <Suggested list={suggestions} />
        </>
      )}
    </div>
  );
}
