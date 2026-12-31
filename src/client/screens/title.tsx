import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import {
  type MouseEvent,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  ViewTransition,
} from 'react';
import { stubColourFor } from '#domain/stub-colour.ts';
import { button } from '../components/button.css.ts';
import { Button } from '../components/button.tsx';
import { BlankStub, Stub } from '../components/stub.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import * as frame from '../frame/frame.css.ts';
import { usePageFrame } from '../frame/page-context.ts';
import { m } from '../paraglide/messages.js';
import { titleQuery } from '../server/later-queries.ts';
import { type ListedStub, LoadFailure, stubsQuery } from '../server/queries.ts';
import { Problem, StaleNotice, Waiting } from '../states/states.tsx';
import { useLogForm } from './log/use-log-form.tsx';
import { detailsOf, ratingOf, statusLabel } from './stub-face.ts';
import * as styles from './title.css.ts';
import { TitleActions } from './title-actions.tsx';
import { About, Keepsake, Seasons, Sources, Suggestions, Viewings } from './title-sections.tsx';

const NOT_FOUND = new Set(['title_not_found', 'not_found']);

type TitleScreenProps = { params: Readonly<Record<string, string>> };

/** Everything about one title, under its ticket. */
export function TitleScreen({ params }: TitleScreenProps) {
  const id = params['id'] ?? '';
  const { headingProps } = usePageFrame();
  const { data, error, isRefetchError, refetch } = useQuery(titleQuery(id));
  // What the list already knows is printed at once, so that the stub can be carried over.
  const sketch = useListed(id);
  const title = data?.title ?? sketch?.title;
  const stub = data ? data.stub : sketch?.stub;
  const isUpToDate = data ? data.isUpToDate : sketch?.isUpToDate;
  const isMissing = error instanceof LoadFailure && NOT_FOUND.has(error.code ?? '');
  const name = isMissing ? m.title_missing_heading() : (title?.name ?? m.title_page());
  const log = useLogForm('log');
  const actions = useRef<HTMLDivElement>(null);
  /** The title that was last given up here, to be asked why. */
  const [droppedId, setDroppedId] = useState<string>();
  const said = data?.stub && Boolean(data.stub.reaction || data.stub.reasons.length > 0);
  const asksWhy = droppedId === id && data?.stub?.status === 'dropped' && !said;
  // Nothing is made yet of one that is only meant to be watched.
  const offersVerdict =
    data?.stub && !asksWhy && (data.stub.status !== 'want' || said || data.stub.rating !== null);
  // Torn once the form is out of the way, so that the tear is seen, and only the once.
  const isWatched = stub?.status === 'watched';
  const [isTorn, setIsTorn] = useState(isWatched);
  if (!log.isOpen && isTorn !== isWatched) setIsTorn(isWatched);

  // Runs after the frame has named the page for what it could know.
  useEffect(() => {
    document.title = m.page_title({ page: name });
  }, [name]);

  if (isMissing) return <Missing />;

  // In the ticket's place until there is one to print, and otherwise under it.
  const pending =
    !data &&
    (error ? (
      <Problem message={error.message} action={m.try_again()} onAction={() => refetch()} />
    ) : (
      <Waiting drawn="part" />
    ));

  return (
    <>
      {/* First, so that its place waits on nothing, and it is one element at every width. */}
      <Leave />
      <StaleNotice isStale={isRefetchError} onRetry={() => refetch()} />
      {title ? (
        <ViewTransition name={`stub-${id}`} share="ticket" default="none">
          <div>
            <Stub
              name={title.name}
              details={detailsOf(title)}
              status={stub ? statusLabel(stub.status, isUpToDate) : m.status_none()}
              rating={stub?.rating ? ratingOf(stub.rating) : undefined}
              colour={stub?.colour ?? stubColourFor(id)}
              torn={isTorn}
              headingLevel={1}
              headingProps={headingProps}
              prominent
            />
          </div>
        </ViewTransition>
      ) : (
        <>
          <h1 {...headingProps} className={visuallyHidden}>
            {name}
          </h1>
          {pending}
        </>
      )}
      {data && (
        <TitleActions
          key={id}
          entry={data}
          log={log}
          group={actions}
          asksWhy={asksWhy}
          onDropped={(isDropped) => setDroppedId(isDropped ? id : undefined)}
        />
      )}
      {log.failure}
      {data ? (
        <>
          <Keepsake entry={data} />
          {offersVerdict && (
            <div className={styles.verdict}>
              <Button
                kind="quiet"
                onPointerEnter={log.prepare}
                onFocus={log.prepare}
                onClick={() => log.open({ mode: 'verdict', titleId: id })}
              >
                {said || data.stub?.rating ? m.verdict_change() : m.verdict_add()}
              </Button>
            </div>
          )}
          {data.title.source === 'manual' && (
            <div className={styles.verdict}>
              <Button
                kind="quiet"
                onPointerEnter={log.prepare}
                onFocus={log.prepare}
                onClick={() => log.open({ mode: 'link', titleId: id })}
              >
                {m.link_open()}
              </Button>
            </div>
          )}
          <Viewings
            entry={data}
            onEdit={(viewingId) => log.open({ mode: 'edit', titleId: id, viewingId })}
          />
          <Seasons
            entry={data}
            onDate={(season) => log.open({ mode: 'season-date', titleId: id, season })}
          />
          <Suggestions entry={data} />
          <About entry={data} />
          <Sources entry={data} />
        </>
      ) : (
        title && pending
      )}
      {log.Form && (
        <log.Form
          {...log.props}
          // The row that was deleted is gone, with the button that opened this.
          onSaved={(logged) => log.setGone(logged.what === 'deleted')}
          returnFocus={() => {
            if (log.isGone) return document.getElementById(headingProps.id);
            const opener = log.opener();
            // What opened it can go with what was saved, as an offer does once it is taken.
            return opener?.isConnected
              ? opener
              : (actions.current?.querySelector('button') ?? null);
          }}
        />
      )}
    </>
  );
}

/** A title as any list has it: the library, a section of it, or what a search found. */
function useListed(id: string): ListedStub | undefined {
  const client = useQueryClient();
  type Held = { pages?: { items: ListedStub[] }[]; items?: ListedStub[] };

  // Watched, so that a list which arrives after the page does is printed from too.
  return useSyncExternalStore(
    (changed) => client.getQueryCache().subscribe(changed),
    () =>
      client
        .getQueriesData<Held>({ queryKey: stubsQuery.queryKey })
        .flatMap(([, held]) => held?.pages?.flatMap((page) => page.items) ?? held?.items ?? [])
        .find((item) => item.title.id === id),
  );
}

/** Back to where one came from, which on a wide screen is beside this already. */
function Leave() {
  const { isBeside } = usePageFrame();
  const { history } = useRouter();

  function back(event: MouseEvent) {
    // Opened in another tab, or with nothing to go back to, the link does as it says.
    const isPlain = !(event.metaKey || event.ctrlKey || event.shiftKey);
    if (!isPlain || !history.canGoBack()) return;
    event.preventDefault();
    history.back();
  }

  return (
    <Link to="/" className={isBeside ? styles.close : frame.above} onClick={back}>
      {isBeside ? m.close_title() : m.back()}
    </Link>
  );
}

function Missing() {
  const { headingProps } = usePageFrame();

  return (
    <div className={frame.ticket}>
      <BlankStub>
        <div className={styles.missing}>
          <h1 {...headingProps} className={styles.missingHeading}>
            {m.title_missing_heading()}
          </h1>
          <p>{m.title_missing()}</p>
          <Link to="/" className={button({ kind: 'primary' })}>
            {m.missing_back()}
          </Link>
        </div>
      </BlankStub>
    </div>
  );
}
