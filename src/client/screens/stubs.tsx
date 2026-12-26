import { useInfiniteQuery, useQuery, useSuspenseInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { MAX_SEARCH_LENGTH } from '#domain/bounds.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import { button } from '../components/button.css.ts';
import { Button } from '../components/button.tsx';
import { Chips } from '../components/chips.tsx';
import { Segmented } from '../components/segmented.tsx';
import { BlankStub } from '../components/stub.tsx';
import { TextField } from '../components/text-field.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { focusPageHeading } from '../frame/focus-heading.ts';
import { useFetched } from '../frame/use-fetched.ts';
import { useSettled } from '../frame/use-settled.ts';
import { useSheet } from '../frame/use-sheet.ts';
import { withPendingStubs } from '../offline/pending.ts';
import { useQueue } from '../offline/queue.ts';
import { m } from '../paraglide/messages.js';
import { prepareStubs, searchStubs, unite } from '../search/search-stubs.ts';
import {
  itemsOf,
  type ListedStub,
  searchQuery,
  stubsQuery,
  watchingQuery,
} from '../server/queries.ts';
import { StaleNotice } from '../states/states.tsx';
import { chipsOf, type Filters } from './filters.ts';
import { keepLayout, type ListLayout, readLayout } from './list-layout.ts';
import { loadFilterSheet } from './load-filter-sheet.ts';
import { LoadMore } from './load-more.tsx';
import * as screen from './screens.css.ts';
import { StubList } from './stub-list.tsx';
import * as styles from './stubs.css.ts';

/** How long typing has to pause before the server is asked, and before a number is read out. */
const ASK_AFTER = 300;
const SAY_AFTER = 800;

const filterFor = (text: string, filters: Filters): StubFilter => ({
  ...filters,
  ...(text.trim() !== '' && { text: text.trim() }),
});

const narrows = (filter: StubFilter) => Object.keys(filter).length > 0;

const isSame = (one: readonly ListedStub[], other: readonly ListedStub[]) =>
  one.length === other.length &&
  // One with a change that waits is made anew each time.
  one.every((item, at) => item === other[at] || JSON.stringify(item) === JSON.stringify(other[at]));

/**
 * Makes the stubs that have arrived ready to search, before anything is typed. An effect
 * runs once they are drawn, so it holds nothing up.
 */
function usePrepared(data: { pages: { items: ListedStub[] }[] } | undefined) {
  useEffect(() => prepareStubs(itemsOf(data, ({ stub }) => stub.id)), [data]);
}

const loadSheet = async () => (await loadFilterSheet()).FilterSheet;

/**
 * What fits: at once from what is on the device, and then from the server, whose answer is
 * the whole of it. What is typed stays in this screen, never in the address or in storage.
 */
function useFound(text: string, filters: Filters) {
  const library = useSuspenseInfiniteQuery(stubsQuery);
  const queue = useQueue();
  const asIfDone = (items: readonly ListedStub[]) => {
    const { listed, fresh } = withPendingStubs(items, queue);
    return [...fresh, ...listed];
  };
  const loaded = asIfDone(itemsOf(library.data, ({ stub }) => stub.id));
  const isWhole = !library.hasNextPage;
  const watched = useQuery({ ...watchingQuery, enabled: !isWhole }).data;
  usePrepared(watched && { pages: [watched] });

  // Typing comes first, and the list follows when there is time.
  const shown = filterFor(useDeferredValue(text), useDeferredValue(filters));
  const asked = filterFor(useSettled(text, ASK_AFTER), filters);
  // With the whole library here, only words need the server: it also searches each viewing.
  const needsServer = (filter: StubFilter) =>
    narrows(filter) && (!isWhole || filter.text !== undefined);
  const search = useInfiniteQuery({ ...searchQuery(asked), enabled: needsServer(asked) });
  usePrepared(library.data);
  usePrepared(search.data);

  const isAsked = JSON.stringify(asked) === JSON.stringify(shown);
  const found = itemsOf(search.data, ({ stub }) => stub.id);
  // The server cannot find what it was not sent. What it found by words stays found by them.
  const { listed: fromServer } = withPendingStubs(found, queue);
  const { text: _, ...attributes } = shown;
  const changed = fromServer.filter((item, at) => item !== found[at]);
  const fitting = new Set(searchStubs(changed, attributes));
  const isGone = (item: ListedStub) => changed.includes(item) && !fitting.has(item);
  const answer =
    needsServer(shown) && isAsked && search.data && !search.isPlaceholderData
      ? [
          ...searchStubs(withPendingStubs([], queue).fresh, shown),
          ...fromServer.filter((item) => !isGone(item)),
        ]
      : undefined;
  const hasFailed = isAsked && search.isError && answer === undefined;
  const isPaused = isAsked && search.fetchStatus === 'paused' && answer === undefined;
  const isWaiting = needsServer(shown) && answer === undefined && !hasFailed && !isPaused;

  const local = narrows(shown)
    ? searchStubs(asIfDone(unite(loaded, watched?.items ?? [], fromServer)), shown)
    : loaded;
  // Until there is something to show for what is typed now, what was there stays.
  const all = answer ?? local;
  const isBlank = all.length === 0 && isWaiting;
  const [last, setLast] = useState({ items: all, isNarrowed: narrows(shown) });
  if (!isBlank && (last.isNarrowed !== narrows(shown) || !isSame(last.items, all)))
    setLast({ items: all, isNarrowed: narrows(shown) });
  const { items, isNarrowed: isListNarrowed } = isBlank
    ? last
    : { items: all, isNarrowed: narrows(shown) };

  const known = isWhole ? loaded : watched ? asIfDone(watched.items) : loaded;
  const watching = known.filter(({ stub }) => stub.status === 'watching');

  const paging = narrows(shown) ? (answer ? search : undefined) : library;

  return {
    library,
    search,
    loaded,
    items,
    watching,
    isNarrowed: narrows(shown),
    /** Whether what is listed is what was narrowed, which lags while there is nothing yet. */
    isListNarrowed,
    isWaiting,
    /** The server could not be asked, so only what is on the device was searched. */
    isPartial: needsServer(shown) && (hasFailed || isPaused),
    canRetry: hasFailed,
    isSettled: isAsked && !isWaiting,
    paging,
    hasMore: paging?.hasNextPage ?? false,
  };
}

export function StubsScreen() {
  const [text, setText] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [layout, setLayout] = useState(readLayout);
  const sheet = useSheet('filters');
  const filtersButton = useRef<HTMLDivElement>(null);
  const found = useFound(text, filters);
  const { library, items, watching, isNarrowed, isWaiting, hasMore, paging } = found;

  const count = items.length;
  const countText = !isNarrowed
    ? hasMore
      ? m.stubs_first({ count })
      : m.stubs_count({ count })
    : isWaiting
      ? m.searching()
      : count === 0
        ? m.nothing_title()
        : hasMore
          ? m.results_more({ count })
          : m.results_count({ count });
  // Read out once typing has paused, and not at every letter.
  const said = useSettled(found.isSettled ? countText : '', SAY_AFTER);
  const chips = chipsOf(filters, setFilters);

  // Fetched only when Filters is about to be used, so that it does not weigh on the library.
  const filterSheet = useFetched(sheet.open, loadSheet);

  function choose(chosen: ListLayout) {
    keepLayout(chosen);
    setLayout(chosen);
  }

  function clear(from: Element) {
    focusPageHeading(from);
    setText('');
    setFilters({});
  }

  if (!isNarrowed && text === '' && found.loaded.length === 0 && !hasMore) {
    return (
      <>
        <StaleNotice isStale={library.isRefetchError} onRetry={() => library.refetch()} />
        <EmptyLibrary />
      </>
    );
  }

  const watchingIds = new Set(watching.map(({ stub }) => stub.id));
  const isSplit = !found.isListNarrowed && watching.length > 0;
  const rest = isSplit ? items.filter(({ stub }) => !watchingIds.has(stub.id)) : items;

  return (
    <>
      <StaleNotice isStale={library.isRefetchError} onRetry={() => library.refetch()} />
      <search className={styles.tools}>
        <div className={styles.search}>
          <TextField
            label={m.search_label()}
            labelHidden
            placeholder={m.search_label()}
            name="search"
            type="search"
            autoComplete="off"
            maxLength={MAX_SEARCH_LENGTH}
            value={text}
            onValueChange={setText}
          />
        </div>
        <div ref={filtersButton}>
          <Button
            kind="quiet"
            onPointerEnter={filterSheet.prepare}
            onFocus={filterSheet.prepare}
            onClick={() => {
              filterSheet.prepare();
              sheet.onOpenChange(true);
            }}
          >
            {chips.length === 0 ? m.filters_open() : m.filters_open_count({ count: chips.length })}
          </Button>
        </div>
        {/* Drawn here, and read from the live region below, which says it once it has settled. */}
        <p className={styles.count} aria-hidden="true">
          {(count > 0 || isWaiting) && countText}
        </p>
        <div className={styles.layout}>
          <Segmented<ListLayout>
            label={m.layout_label()}
            labelHidden
            compact
            name="layout"
            options={[
              { value: 'grid', label: m.layout_grid() },
              { value: 'list', label: m.layout_list() },
            ]}
            value={layout}
            onValueChange={choose}
          />
        </div>
      </search>
      <p role="status" className={visuallyHidden}>
        {said}
      </p>
      <div className={filterSheet.isSlow || filterSheet.hasFailed ? styles.notice : visuallyHidden}>
        <p role="status" className={styles.quiet}>
          {filterSheet.isSlow && m.loading()}
          {filterSheet.hasFailed && m.filters_failed()}
        </p>
        {filterSheet.hasFailed && (
          <Button
            kind="quiet"
            onClick={(event) => {
              focusPageHeading(event.currentTarget);
              filterSheet.retry();
            }}
          >
            {filterSheet.retryLabel}
          </Button>
        )}
      </div>
      <Chips
        label={m.chips_label()}
        chips={chips}
        removeLabel={m.chip_remove()}
        clearLabel={m.clear_all()}
        onClear={() => setFilters({})}
        onEmptied={() => filtersButton.current?.querySelector('button')?.focus()}
      />
      <div className={found.isPartial ? styles.notice : visuallyHidden}>
        <p role="status" className={styles.quiet}>
          {found.isPartial && m.search_partial()}
        </p>
        {found.isPartial && found.canRetry && (
          <Button
            kind="quiet"
            onClick={(event) => {
              focusPageHeading(event.currentTarget);
              found.search.refetch();
            }}
          >
            {m.try_again()}
          </Button>
        )}
      </div>
      {isSplit ? (
        <>
          <section className={styles.section}>
            <h2 className={styles.heading}>{m.watching_heading()}</h2>
            <StubList items={watching} layout={layout} headingLevel={3} />
          </section>
          {rest.length > 0 && (
            <section className={styles.section}>
              <h2 className={styles.heading}>{m.rest_heading()}</h2>
              <StubList items={rest} layout={layout} headingLevel={3} />
            </section>
          )}
        </>
      ) : (
        <StubList items={items} layout={layout} headingLevel={2} />
      )}
      {count === 0 && !isWaiting && (
        <div className={styles.card}>
          <BlankStub>
            <div className={styles.nothing}>
              <h2 className={styles.heading}>{m.nothing_title()}</h2>
              <p>{m.nothing_hint()}</p>
              <Button kind="quiet" onClick={(event) => clear(event.currentTarget)}>
                {m.nothing_clear()}
              </Button>
            </div>
          </BlankStub>
        </div>
      )}
      <LoadMore
        key={isNarrowed ? 'found' : 'library'}
        hasMore={hasMore}
        isLoading={paging?.isFetching ?? false}
        hasFailed={paging?.isFetchNextPageError ?? false}
        onLoad={() => paging?.fetchNextPage({ cancelRefetch: false })}
      />
      {filterSheet.value && (
        <filterSheet.value
          {...sheet}
          filters={filters}
          onChange={setFilters}
          loaded={found.loaded}
          count={isWaiting || hasMore || !isNarrowed ? undefined : count}
        />
      )}
    </>
  );
}

/** Two ways to begin: by hand, or by telling Claude. */
function EmptyLibrary() {
  return (
    <div className={screen.empty}>
      <h2 className={screen.lead}>{m.empty_title()}</h2>
      <BlankStub>
        <section className={screen.way}>
          <h3 className={screen.wayHeading}>{m.empty_add_heading()}</h3>
          <p>{m.empty_add()}</p>
          <Link to="/add" className={button({ kind: 'primary' })}>
            {m.add_heading()}
          </Link>
        </section>
      </BlankStub>
      <BlankStub>
        <section className={screen.way}>
          <h3 className={screen.wayHeading}>{m.empty_connect_heading()}</h3>
          <p>{m.empty_connect()}</p>
          <code className={screen.address}>{`${location.origin}/mcp`}</code>
        </section>
      </BlankStub>
    </div>
  );
}
