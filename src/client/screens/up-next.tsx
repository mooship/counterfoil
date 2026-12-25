import { useInfiniteQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { BlankStub } from '../components/stub.tsx';
import { m } from '../paraglide/messages.js';
import { itemsOf, type ListedStub } from '../server/queries.ts';
import { newSeasonsQuery, suggestionsQuery, watchlistQuery } from '../server/up-next-queries.ts';
import { StaleNotice } from '../states/states.tsx';
import { NewSeasons } from './new-seasons.tsx';
import { ShowMore } from './settings/show-more.tsx';
import { StubList } from './stub-list.tsx';
import { Suggested } from './suggested.tsx';
import * as styles from './up-next.css.ts';
import { type List, Part } from './up-next-part.tsx';

/** More than this and what Claude suggested is many screens down on a phone. */
const FIRST_SHOWN = 6;

function Watchlist({ list }: { list: List<ListedStub> }) {
  const items = itemsOf(list.data, ({ stub }) => stub.id);
  const [isAll, setAll] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const shown = isAll ? items : items.slice(0, FIRST_SHOWN);
  const isCut = shown.length < items.length;

  return (
    <Part
      heading={m.watchlist_heading()}
      list={list}
      foot={
        <ShowMore
          place={place}
          rows="article a"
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
        <div ref={place}>
          <StubList items={shown} layout="grid" headingLevel={3} hidesStatus />
        </div>
      )}
    </Part>
  );
}

export function UpNextScreen() {
  const seasons = useInfiniteQuery(newSeasonsQuery);
  const watchlist = useInfiniteQuery(watchlistQuery);
  const suggestions = useInfiniteQuery(suggestionsQuery);
  const all = [seasons, watchlist, suggestions];

  return (
    <div className={styles.screen}>
      <StaleNotice
        isStale={all.some((list) => list.isRefetchError)}
        onRetry={() => {
          for (const list of all) if (list.isRefetchError) list.refetch();
        }}
      />
      <NewSeasons list={seasons} />
      <Watchlist list={watchlist} />
      <Suggested list={suggestions} />
    </div>
  );
}
