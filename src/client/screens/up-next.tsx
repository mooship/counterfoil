import { useInfiniteQuery } from '@tanstack/react-query';
import { BlankStub } from '../components/stub.tsx';
import { m } from '../paraglide/messages.js';
import type { ListedStub } from '../server/queries.ts';
import { newSeasonsQuery, suggestionsQuery, watchlistQuery } from '../server/up-next-queries.ts';
import { StaleNotice } from '../states/states.tsx';
import { NewSeasons } from './new-seasons.tsx';
import { StubList } from './stub-list.tsx';
import { Suggested } from './suggested.tsx';
import * as styles from './up-next.css.ts';
import { itemsOf, type List, Part } from './up-next-part.tsx';

function Watchlist({ list }: { list: List<ListedStub> }) {
  const items = itemsOf(list, ({ stub }) => stub.id);

  return (
    <Part heading={m.watchlist_heading()} list={list}>
      {items.length === 0 ? (
        <div className={styles.blank}>
          <BlankStub>
            <p>{m.watchlist_none()}</p>
          </BlankStub>
        </div>
      ) : (
        <StubList items={items} layout="grid" headingLevel={3} />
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
