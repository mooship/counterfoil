import {
  onlineManager,
  type QueryClient,
  skipToken,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { CatchBoundary, Link, useRouter, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  type ReactNode,
  type RefObject,
  Suspense,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { button } from '../components/button.css.ts';
import { BlankStub } from '../components/stub.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { COPY_KEY } from '../offline/kept.ts';
import { m } from '../paraglide/messages.js';
import { LoadFailure, resetFailed } from '../server/queries.ts';
import { OfflineNotice, Problem, useIsOnline, Waiting } from '../states/states.tsx';
import * as styles from './frame.css.ts';
import { measureBar } from './keep-clear.ts';
import {
  ListTabContext,
  PageFrameContext,
  type Saved,
  SavedContext,
  ShownPathContext,
} from './page-context.ts';
import { onArrival } from './pointer.ts';
import { reloadPage } from './reload.ts';
import type { Page as OtherPage } from './routes.tsx';
import { SavedMessage } from './saved.tsx';
import type { Tab } from './tabs.ts';
import { mayReload } from './use-fetched.ts';
import { useHasPanes } from './use-has-panes.ts';
import { whenIdle } from './when-idle.ts';

/** One for each path, as a hidden page is not drawn again until React has time to spare. */
const headingId = (path: string) => `heading:${path}`;

export function Frame({
  tabs,
  entries,
  entranceRef,
  isUnchecked,
}: {
  tabs: readonly Tab[];
  /** How often the owner has signed in since the frame was made. */
  entries: number;
  entranceRef: RefObject<boolean>;
  /**
   * The server has not yet said that there is a session. Only the library is then drawn, which
   * has nothing to use until its answers are let in. Elsewhere something could be typed, or
   * sent, and be lost if the answer is no.
   */
  isUnchecked: boolean;
}) {
  const router = useRouter();
  // Deferred, so that React renders a change of page as a transition. That is what the
  // `<ViewTransition>` of a ticket answers to, and the router's own store cannot be read in one.
  const match = useDeferredValue(useRouterState({ select: ({ matches }) => matches.at(-1) }));
  // The path is that of the match, which comes after the address while code is being fetched.
  // Until then the page that was left stays, and nothing is taken for missing.
  const path = match?.pathname ?? router.state.location.pathname;
  const from = useDeferredValue(useRouterState({ select: ({ location }) => location.state.from }));
  const tab = tabs.find((each) => each.path === path);
  // The address comes first, and takes the mark off a tab's link before the page is drawn.
  const address = useRouterState({ select: ({ location }) => location.pathname });
  const isOffTabs = !tabs.some((each) => each.path === address);
  const route = match && router.routesById[match.routeId as keyof typeof router.routesById];
  const otherName = route?.options.staticData?.name;
  const Other = otherName && (route.options.component as OtherPage['Screen'] | undefined);
  const hasPanes = useHasPanes();
  // The list that a page belongs to is the one it was opened from. After a direct visit
  // there is nothing to go by, and the route says which.
  const fallback = route?.options.staticData?.beside;
  const list = fallback ? tabs.find((each) => each.path === (from ?? fallback)) : undefined;
  const beside = hasPanes ? list : undefined;
  const current = tab ?? beside;
  const above = tabs.find((each) => each.path === route?.options.staticData?.under);
  // A tab is made when it is first opened, and then kept.
  const [opened, setOpened] = useState<readonly Tab[]>([]);
  if (current && !opened.includes(current)) setOpened([...opened, current]);
  const name = tab?.name() ?? otherName?.() ?? m.missing_title();
  useKeptPlaces(current?.path ?? path, current !== undefined);
  const awaitedRef = useArrival(path, name, tab !== undefined, hasPanes, entranceRef);
  const [saved, setSaved] = useState<(Saved & { number: number }) | null>(null);
  const say = (next: Saved) => setSaved((last) => ({ ...next, number: (last?.number ?? 0) + 1 }));

  return (
    <div className={styles.frame}>
      {/* What is at the foot of a phone, before the page so that it is soon got to. */}
      <div className={styles.foot}>
        <SavedMessage saved={saved} onDone={() => setSaved(null)} />
        <nav ref={measureBar} className={styles.nav} aria-label={m.tabs_label()}>
          <p className={styles.wordmark}>{m.app_name()}</p>
          {/* Filled by the service worker's code, which is fetched later. */}
          <div id="update" role="status" />
          <ul className={styles.tabs}>
            {tabs.map((each) => (
              <li key={each.path}>
                <Link
                  to={each.path}
                  className={styles.tab}
                  activeOptions={{ exact: true }}
                  // What it opens with is fetched once it is reached for, and not before.
                  onPointerDown={each.prepare}
                  onPointerEnter={each.prepare}
                  onFocus={each.prepare}
                  onClick={(event) => {
                    // Not `tab`, which stays the last one until the next has been drawn.
                    if (router.latestLocation.pathname !== each.path || !each.again) return;
                    // Or the link would go to where it is, and close what this opens.
                    event.preventDefault();
                    each.again();
                  }}
                  // Marked, though not the page: what is open was opened from it, or is under it.
                  // And kept until then, or the picture of the bar as it was would have no mark.
                  {...((tab ? each === tab && isOffTabs : each === list || each === above) && {
                    'aria-current': 'true',
                  })}
                >
                  {each.name()}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <main className={beside ? styles.split : styles.main}>
        <Offline />
        {beside && (
          <a
            className={styles.skip}
            href={`#${headingId(path)}`}
            onClick={(event) => {
              event.preventDefault();
              document.getElementById(headingId(path))?.focus();
            }}
          >
            {m.skip_to_title()}
          </a>
        )}
        <SavedContext value={say}>
          <ShownPathContext value={path}>
            {opened.map((each) => (
              <Activity key={each.path} mode={each === current ? 'visible' : 'hidden'}>
                <Page
                  path={each.path}
                  name={each.name()}
                  entries={entries}
                  isHeld={isUnchecked && each.path !== '/'}
                >
                  <ListTabContext value={each.path}>
                    <each.Screen />
                  </ListTabContext>
                </Page>
              </Activity>
            ))}
            {!tab && (
              <Page
                key={path}
                path={path}
                name={name}
                above={above}
                entries={entries}
                isHeld={isUnchecked}
                isBeside={beside !== undefined}
                awaitedRef={route?.options.staticData?.ownHeading ? awaitedRef : undefined}
              >
                {Other ? (
                  <Other params={match?.params as Record<string, string>} />
                ) : (
                  <div className={styles.ticket}>
                    <BlankStub>
                      <Link to="/" className={button({ kind: 'primary' })}>
                        {m.missing_back()}
                      </Link>
                    </BlankStub>
                  </div>
                )}
              </Page>
            )}
          </ShownPathContext>
        </SavedContext>
      </main>
    </div>
  );
}

/**
 * One window scrolls for every page, so the place in each tab is noted, and gone back to. This
 * belongs to the frame and not to a page: React may run the effects of a page again while it is
 * being read, which would carry a reader back to the place that was noted last.
 */
function useKeptPlaces(shown: string, isTab: boolean) {
  const places = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    window.scrollTo(0, places.current.get(shown) ?? 0);
    if (!isTab) return;
    const note = () => places.current.set(shown, window.scrollY);
    addEventListener('scroll', note, { passive: true });
    return () => removeEventListener('scroll', note);
  }, [shown, isTab]);
}

/** A link to `path` that can be seen in the pages, such as the stub of a title. */
const linkTo = (path: string) =>
  [...document.querySelectorAll<HTMLElement>('main a')].find(
    (link) => link.getAttribute('href') === path && link.checkVisibility(),
  );

/**
 * After a change of page, focus goes to its heading, which says where one is. Back at a
 * list, it goes to what led away from it, and the list is left where it was.
 */
function useArrival(
  path: string,
  name: string,
  isTab: boolean,
  hasPanes: boolean,
  entranceRef: RefObject<boolean>,
) {
  const last = useRef(path);
  // The path whose heading is still to come, and is to be focused when it does.
  const awaitedRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    document.title = m.page_title({ page: name });
    if (last.current === path && !entranceRef.current) return;
    const led = isTab ? linkTo(last.current) : undefined;
    last.current = path;
    entranceRef.current = false;
    const target = led ?? document.getElementById(headingId(path));
    awaitedRef.current = target ? null : path;
    target?.focus(onArrival);
    // A list beside a title gets its columns back when that closes, which can carry the stub
    // out of sight. A phone's list was not laid out anew, and stays where it was.
    if (hasPanes) led?.scrollIntoView({ block: 'nearest' });
  }, [path, name, isTab, hasPanes, entranceRef]);

  return awaitedRef;
}

/** A screen under its heading. Whatever fails inside it leaves the tabs standing. */
function Page({
  path,
  name,
  above,
  entries,
  isHeld,
  isBeside = false,
  awaitedRef,
  children,
}: {
  path: string;
  name: string;
  /** The tab that the page is under. */
  above?: Tab | undefined;
  entries: number;
  /** Drawn as blank tickets, under its heading, until the session is known. */
  isHeld: boolean;
  isBeside?: boolean;
  /** Given for a page that draws its own heading. */
  awaitedRef?: RefObject<string | null> | undefined;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [failures, setFailures] = useState(0);
  const ownHeading = awaitedRef !== undefined;

  /** Focuses a heading that arrives late, or in place of one that had focus. */
  function headingRef(heading: HTMLElement | null) {
    if (!heading || !awaitedRef) return;
    if (awaitedRef.current === path) {
      awaitedRef.current = null;
      heading.focus(onArrival);
    }
    return () => {
      if (document.activeElement === heading) awaitedRef.current = path;
    };
  }
  const headingProps = { id: headingId(path), tabIndex: -1, ref: headingRef } as const;
  // A page with its own heading has no name to show until it knows what it is.
  const heading = (
    <h1 {...headingProps} className={ownHeading ? visuallyHidden : styles.heading}>
      {name}
    </h1>
  );

  // A page with its own heading then draws a link and a part, so its blanks are there already.
  const room = <div className={styles.linkRoom[isBeside ? 'beside' : 'alone']} />;
  const waiting = ownHeading ? (
    <>
      {heading}
      {room}
      <Waiting drawn="part" />
    </>
  ) : (
    <Waiting drawn={path === '/' ? 'library' : 'page'} />
  );

  // A pane beside a list is a region of its own, named by its heading, and with no name a
  // section is none. One element at every width, or a change of width would draw the page anew.
  return (
    <section
      className={isBeside ? styles.aside : styles.page}
      data-page
      {...(isBeside && { 'aria-labelledby': headingId(path) })}
    >
      {above && (
        <Link to={above.path} className={styles.above}>
          {m.back_to({ page: above.name() })}
        </Link>
      )}
      {!ownHeading && heading}
      <CatchBoundary
        getResetKey={() => `${failures} ${entries}`}
        errorComponent={({ error }) => (
          <>
            {ownHeading && heading}
            {error instanceof LoadFailure ? (
              <Problem
                message={error.message}
                action={m.try_again()}
                onAction={() => {
                  document.getElementById(headingId(path))?.focus({ preventScroll: true });
                  resetFailed(client);
                  setFailures((count) => count + 1);
                }}
              />
            ) : (
              <Fault />
            )}
            {/* A new version may be what puts the screen right. */}
            <WorkerStart />
          </>
        )}
      >
        <Suspense fallback={waiting}>
          {isHeld ? (
            waiting
          ) : (
            <>
              <PageFrameContext value={{ headingProps, isBeside }}>{children}</PageFrameContext>
              <WorkerStart />
            </>
          )}
        </Suspense>
      </CatchBoundary>
    </section>
  );
}

/**
 * Such as the code of a screen that did not arrive, which only a new page asks for again.
 * Without a network that would end on a page of the browser's own, and done unasked it would
 * lose what was typed in the other tabs.
 */
function Fault() {
  const [wasOffline] = useState(() => !onlineManager.isOnline());

  if (!useIsOnline()) return <p role="status">{m.offline_screen()}</p>;
  return (
    <Problem
      message={wasOffline ? m.online_again() : m.problem_screen()}
      action={m.reload()}
      onAction={() => {
        if (mayReload()) reloadPage();
      }}
    />
  );
}

/**
 * Keeps the library on the device, and in a build, which alone has one, starts the worker.
 * Outside the component, as the compiler takes no `import()` there.
 */
function startWorker(client: QueryClient) {
  import('../pwa/register.ts')
    .then(({ keepLibrary, start }) => {
      keepLibrary(client);
      if (import.meta.env.PROD) start();
    })
    .catch(() => {});
}

/**
 * Registers the worker once the screen beside it has something to show, or has failed, and the
 * browser has nothing else to do. While it is awaited React runs no effect here. Installing fetches the whole app.
 */
function WorkerStart() {
  const client = useQueryClient();
  useEffect(() => whenIdle(() => startWorker(client)), [client]);
  return null;
}

/** The offline notice, with from when the copy is once that is known (offline/keep.ts). */
function Offline() {
  const { data } = useQuery<string>({ queryKey: COPY_KEY, queryFn: skipToken });
  return <OfflineNotice aged={data} />;
}
