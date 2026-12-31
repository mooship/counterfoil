import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { MAX_SEARCH_LENGTH } from '#domain/bounds.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import type { StubOrder } from '#domain/stub-order.ts';
import type { TitleKind } from '#domain/title.ts';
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
import { m } from '../paraglide/messages.js';
import { prepareStubs, searchStubs, unite } from '../search/search-stubs.ts';
import {
  itemsOf,
  type ListedStub,
  searchQuery,
  stubsQuery,
  WATCHLIST_KEY,
  WHOLE_KEY,
} from '../server/queries.ts';
import { StaleNotice, UpdatedNotice } from '../states/states.tsx';
import { chipsOf, type Filters } from './filters.ts';
import {
  keepLayout,
  keepOrder,
  keepStartsWatched,
  type ListLayout,
  readLayout,
  readOrder,
} from './list-layout.ts';
import { loadFilterSheet } from './load-filter-sheet.ts';
import { LoadMore } from './load-more.tsx';
import * as screen from './screens.css.ts';
import { useSections } from './sections.ts';
import { StubList } from './stub-list.tsx';
import { ChangeNotice, StubSections } from './stub-sections.tsx';
import * as styles from './stubs.css.ts';

/** How long typing has to pause before the server is asked, and before a number is read out. */
const ASK_AFTER = 300;
const SAY_AFTER = 800;

const filterFor = (text: string, filters: Filters, kind: TitleKind | undefined): StubFilter => ({
  ...filters,
  ...(text.trim() !== '' && { text: text.trim() }),
  ...(kind && { kind }),
});

/** A kind alone keeps the sections, and anything else gives one list. */
const narrows = (filter: StubFilter) => Object.keys(filter).some((key) => key !== 'kind');

const isSame = (one: readonly ListedStub[], other: readonly ListedStub[]) =>
  one.length === other.length && one.every((item, at) => item === other[at]);

/**
 * Makes the stubs that have arrived ready to search, before anything is typed. An effect
 * runs once they are drawn, so it holds nothing up.
 */
function usePrepared(items: readonly ListedStub[]) {
  useEffect(() => prepareStubs(items));
}

const NO_CHANGE = { isSlow: false, hasFailed: false, retry: () => {} };

const loadSheet = async () => (await loadFilterSheet()).FilterSheet;

/**
 * What fits: at once from what is on the device, and then from the server, whose answer is
 * the whole of it, with what is only in Up next. What is typed stays in this screen, never in
 * the address or in storage.
 */
function useFound(
  text: string,
  filters: Filters,
  kind: TitleKind | undefined,
  loaded: readonly ListedStub[],
) {
  usePrepared(loaded);
  // What Up next fetched, if it has been visited, and the whole library as it is kept for use
  // without a connection. Nothing is asked for here.
  const client = useQueryClient();
  const later = client.getQueryData<{ pages: { items: ListedStub[] }[] }>(WATCHLIST_KEY);
  const whole = client.getQueryData<{ items: ListedStub[] }>(WHOLE_KEY)?.items;
  usePrepared(text === '' ? [] : (whole ?? []));

  // Typing comes first, and the list follows when there is time.
  const shown = filterFor(useDeferredValue(text), useDeferredValue(filters), kind);
  const asked = filterFor(useSettled(text, ASK_AFTER), filters, kind);
  const search = useInfiniteQuery({ ...searchQuery(asked), enabled: narrows(asked) });
  const fromServer = itemsOf(search.data, ({ stub }) => stub.id);
  usePrepared(fromServer);

  const isNarrowed = narrows(shown);
  const isAsked = JSON.stringify(asked) === JSON.stringify(shown);
  const answer =
    isNarrowed && isAsked && search.data && !search.isPlaceholderData ? fromServer : undefined;
  const hasFailed = isAsked && search.isError && answer === undefined;
  const isPaused = isAsked && search.fetchStatus === 'paused' && answer === undefined;
  const isWaiting = isNarrowed && answer === undefined && !hasFailed && !isPaused;

  // Until there is something to show for what is typed now, what was there stays.
  const found =
    answer ??
    (isNarrowed
      ? searchStubs(
          unite(
            // First, as they may be older than the rest, and the last of two is kept.
            whole ?? [],
            itemsOf(later, ({ stub }) => stub.id),
            [...loaded],
            fromServer,
          ),
          shown,
        )
      : ([] as const));
  const isBlank = found.length === 0 && isWaiting;
  const [last, setLast] = useState({ items: found, isNarrowed });
  if (!isBlank && (last.isNarrowed !== isNarrowed || !isSame(last.items, found)))
    setLast({ items: found, isNarrowed });
  const list = isBlank ? last : { items: found, isNarrowed };

  return {
    search,
    items: list.items,
    isNarrowed,
    /** Whether what is listed is what was narrowed, which lags while there is nothing yet. */
    isListNarrowed: list.isNarrowed,
    isWaiting,
    /** Whether the whole library is on the device, to be searched there. */
    hasWhole: whole !== undefined,
    /** Whether the server has not answered, so that only what is on the device was searched. */
    isDeviceOnly: isNarrowed && answer === undefined,
    /** The server could not be asked, so only what is on the device was searched. */
    isPartial: isNarrowed && (hasFailed || isPaused),
    canRetry: hasFailed,
    isSettled: isAsked && !isWaiting,
    hasMore: isNarrowed && answer !== undefined && search.hasNextPage,
  };
}

export function StubsScreen() {
  const [text, setText] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [layout, setLayout] = useState(readLayout);
  const [kind, setKind] = useState<TitleKind>();
  const [order, setOrder] = useState(readOrder);
  // Which control was used last, as a change is spoken of beside it.
  const [used, setUsed] = useState<'kind' | 'order'>('kind');
  const sheet = useSheet('filters');
  const filtersButton = useRef<HTMLDivElement>(null);
  const kindSwitch = useRef<HTMLDivElement>(null);
  const library = useSections({ kind, order });
  const found = useFound(text, filters, kind, library.loaded);
  const { isNarrowed, isWaiting } = found;

  const isRestWaiting = found.isDeviceOnly && !library.isWhole && !found.hasWhole;

  const count = isNarrowed ? found.items.length : library.items.length;
  const hasMore = isNarrowed ? found.hasMore : library.hasMore;
  const countText = !isNarrowed
    ? hasMore
      ? // With none known yet, there is nothing to say.
        count > 0
        ? m.stubs_more_than({ count })
        : ''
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

  // Sections with nothing in them may mean an empty library, or one with titles only in Up next.
  const hasNothing = !isNarrowed && text === '' && count === 0 && !hasMore;
  const all = useInfiniteQuery({ ...stubsQuery, enabled: hasNothing });
  // Of the whole library, which is what is drawn as it opens.
  const { watching, upToDate, paused, watched } = library.sections;
  const startsWatched =
    watching.length + upToDate.length + paused.length === 0 && watched.length > 0;
  const isOfAll = library.shown.kind === undefined;
  useEffect(() => {
    if (isOfAll) keepStartsWatched(startsWatched);
  }, [isOfAll, startsWatched]);
  const isEmpty =
    hasNothing && library.shown.kind === undefined && all.data?.pages[0]?.items.length === 0;

  function choose(chosen: ListLayout) {
    keepLayout(chosen);
    setLayout(chosen);
  }

  function sort(chosen: StubOrder) {
    keepOrder(chosen);
    setOrder(chosen);
    setUsed('order');
  }

  function clear(from: Element) {
    focusPageHeading(from);
    setText('');
    setFilters({});
  }

  // The sort control is there only with something watched, and not beside a search.
  const isAtSort = used === 'order' && !found.isListNarrowed && library.sections.watched.length > 0;

  const stale = (
    <>
      <StaleNotice isStale={library.isStale} onRetry={library.refetch} />
      <UpdatedNotice onShow={library.update} />
    </>
  );

  if (isEmpty) {
    return (
      <>
        {stale}
        <EmptyLibrary />
      </>
    );
  }

  return (
    <>
      {stale}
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
        <div ref={kindSwitch}>
          <Segmented<TitleKind | 'all'>
            label={m.filter_kind()}
            labelHidden
            compact
            name="kind"
            options={[
              { value: 'all', label: m.kind_all() },
              { value: 'film', label: m.filter_films() },
              { value: 'series', label: m.filter_series() },
            ]}
            value={kind ?? 'all'}
            onValueChange={(chosen) => {
              setKind(chosen === 'all' ? undefined : chosen);
              setUsed('kind');
            }}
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
      <div className={found.isPartial || isRestWaiting ? styles.notice : visuallyHidden}>
        <p role="status" className={styles.quiet}>
          {found.isPartial && m.search_partial()}
        </p>
        <p role="status" className={styles.quiet}>
          {isRestWaiting && m.search_rest_waiting()}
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
      <ChangeNotice
        {...(isAtSort ? NO_CHANGE : library.change)}
        control={() => kindSwitch.current?.querySelector('input:checked')}
      />
      {found.isListNarrowed ? (
        <StubList items={found.items} layout={layout} headingLevel={2} />
      ) : (
        <StubSections
          sections={library.sections}
          layout={layout}
          order={library.shown.order}
          wantedOrder={order}
          onOrder={sort}
          change={isAtSort ? library.change : NO_CHANGE}
        />
      )}
      {hasNothing && !all.isPending && <NothingWatched kind={library.shown.kind} />}
      {isNarrowed && count === 0 && !isWaiting && (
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
      {isNarrowed ? (
        <LoadMore
          key="found"
          hasMore={found.hasMore}
          isLoading={found.search.isFetching}
          hasFailed={found.search.isFetchNextPageError}
          isComing={found.search.isFetchingNextPage}
          onLoad={() => found.search.fetchNextPage({ cancelRefetch: false })}
        />
      ) : (
        <LoadMore key="library" {...library.more} />
      )}
      {filterSheet.value && (
        <filterSheet.value
          {...sheet}
          filters={filters}
          onChange={setFilters}
          loaded={library.loaded}
          count={isWaiting || hasMore || !isNarrowed ? undefined : count}
        />
      )}
    </>
  );
}

const nothingWatched = {
  all: m.nothing_watched,
  film: m.nothing_watched_films,
  series: m.nothing_watched_series,
};

/** A library, or a kind in it, of which nothing has been started or finished. */
function NothingWatched({ kind }: { kind: TitleKind | undefined }) {
  return (
    <div className={styles.card}>
      <BlankStub>
        <div className={styles.nothing}>
          <h2 className={styles.heading}>{nothingWatched[kind ?? 'all']()}</h2>
          <Link to="/up-next" className={button({ kind: 'quiet' })}>
            {m.nothing_watched_link()}
          </Link>
        </div>
      </BlankStub>
    </div>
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
