import { onlineManager, useQueryClient } from '@tanstack/react-query';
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
  ViewTransition,
} from 'react';
import { BlankStub } from '../components/stub.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { m } from '../paraglide/messages.js';
import { LoadFailure, resetFailed } from '../server/queries.ts';
import { OfflineNotice, Problem, useIsOnline, Waiting } from '../states/states.tsx';
import * as styles from './frame.css.ts';
import { ListTabContext, PageFrameContext, ShownPathContext } from './page-context.ts';
import { reloadPage } from './reload.ts';
import type { Page as OtherPage } from './routes.tsx';
import { type Saved, SavedContext, SavedMessage } from './saved.tsx';
import type { Tab } from './tabs.ts';
import { useHasPanes } from './use-is-wide.ts';

/** One for each path, as a hidden page is not drawn again until React has time to spare. */
const headingId = (path: string) => `heading:${path}`;

export function Frame({
  tabs,
  entries,
  entranceRef,
}: {
  tabs: readonly Tab[];
  /** How often the owner has signed in since the frame was made. */
  entries: number;
  entranceRef: RefObject<boolean>;
}) {
  const pathname = useRouterState({ select: ({ location }) => location.pathname });
  // Deferred, so that React renders a change of page as a transition. That is what
  // `<ViewTransition>` answers to, and the router's own store cannot be read in one.
  // A page that is not a tab is what the router has matched.
  const router = useRouter();
  const match = useDeferredValue(useRouterState({ select: ({ matches }) => matches.at(-1) }));
  // The path is that of the match, which comes after the address while code is being fetched.
  // Until then the page that was left stays, and nothing is taken for missing.
  const deferredPathname = useDeferredValue(pathname);
  const path = match?.pathname ?? deferredPathname;
  const from = useDeferredValue(useRouterState({ select: ({ location }) => location.state.from }));
  const tab = tabs.find((each) => each.path === path);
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
        <nav className={styles.nav} aria-label={m.tabs_label()}>
          <p className={styles.wordmark}>{m.app_name()}</p>
          <ul className={styles.tabs}>
            {tabs.map((each) => (
              <li key={each.path}>
                <Link
                  to={each.path}
                  className={styles.tab}
                  activeOptions={{ exact: true }}
                  // Marked, though not the page: what is open was opened from it.
                  {...(!tab && each === list && { 'aria-current': 'true' })}
                >
                  {each.name()}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <main className={beside ? styles.split : styles.main}>
        <OfflineNotice />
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
                <ViewTransition default="none" enter="auto" exit="auto">
                  <Page tabs={tabs} path={each.path} name={each.name()} entries={entries}>
                    <ListTabContext value={each.path}>
                      <each.Screen />
                    </ListTabContext>
                  </Page>
                </ViewTransition>
              </Activity>
            ))}
            {!tab && (
              <Page
                key={path}
                tabs={tabs}
                path={path}
                name={name}
                entries={entries}
                isBeside={beside !== undefined}
                awaitedRef={route?.options.staticData?.ownHeading ? awaitedRef : undefined}
              >
                {Other ? (
                  <Other params={match?.params as Record<string, string>} />
                ) : (
                  <div className={styles.ticket}>
                    <BlankStub>
                      <Link to="/" className={styles.link}>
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
    target?.focus({ preventScroll: true });
    // A list beside a title gets its columns back when that closes, which can carry the stub
    // out of sight. A phone's list was not laid out anew, and stays where it was.
    if (hasPanes) led?.scrollIntoView({ block: 'nearest' });
  }, [path, name, isTab, hasPanes, entranceRef]);

  return awaitedRef;
}

/**
 * How long after a screen is drawn the code of the other tabs is asked for. Long enough that
 * the screen is seen and in use first, which the budget of the first load counts on.
 */
export const FETCH_TABS_AFTER = 3000;

/**
 * Fetches the code of every tab, so that losing the network does not matter. Beside a screen
 * and under the same boundary, it runs only once that screen is drawn, and so holds up none.
 */
function FetchTabs({ tabs }: { tabs: readonly Tab[] }) {
  useEffect(() => {
    const timer = setTimeout(() => {
      // A failure here is met, and said, when the tab is opened.
      for (const each of tabs) each.load?.().catch(() => {});
    }, FETCH_TABS_AFTER);
    return () => clearTimeout(timer);
  }, [tabs]);
  return null;
}

/** A screen under its heading. Whatever fails inside it leaves the tabs standing. */
function Page({
  tabs,
  path,
  name,
  entries,
  isBeside = false,
  awaitedRef,
  children,
}: {
  tabs: readonly Tab[];
  path: string;
  name: string;
  entries: number;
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
      heading.focus({ preventScroll: true });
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

  // A pane beside a list is a region of its own, named by its heading.
  const Element = isBeside ? 'section' : 'div';

  return (
    <Element
      className={isBeside ? styles.aside : styles.page}
      data-page
      {...(isBeside && { 'aria-labelledby': headingId(path) })}
    >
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
          </>
        )}
      >
        <Suspense
          fallback={
            <>
              {ownHeading && heading}
              <Waiting />
            </>
          }
        >
          <PageFrameContext value={{ headingProps, isBeside }}>{children}</PageFrameContext>
          <FetchTabs tabs={tabs} />
        </Suspense>
      </CatchBoundary>
    </Element>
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
      onAction={reloadPage}
    />
  );
}
