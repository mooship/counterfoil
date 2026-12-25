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
import { m } from '../paraglide/messages.js';
import { LoadFailure, resetFailed } from '../server/queries.ts';
import { OfflineNotice, Problem, useIsOnline, Waiting } from '../states/states.tsx';
import * as styles from './frame.css.ts';
import { reloadPage } from './reload.ts';
import type { Page as OtherPage } from './routes.tsx';
import type { Tab } from './tabs.ts';
import { whenIdle } from './when-idle.ts';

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
  const path = useDeferredValue(pathname);
  const current = tabs.find((tab) => tab.path === path);
  // A tab is made when it is first opened, and then kept.
  const [opened, setOpened] = useState<readonly Tab[]>([]);
  if (current && !opened.includes(current)) setOpened([...opened, current]);
  // A page that is not a tab: what the router matched, held back with the path.
  const router = useRouter();
  const match = useDeferredValue(useRouterState({ select: ({ matches }) => matches.at(-1) }));
  const route = match && router.routesById[match.routeId as keyof typeof router.routesById];
  const otherName = route?.options.staticData?.name;
  const Other = otherName && (route.options.component as OtherPage['Screen'] | undefined);
  const above = tabs.find((tab) => tab.path === route?.options.staticData?.under);
  const name = current?.name() ?? otherName?.() ?? m.missing_title();
  useArrival(path, name, entranceRef);

  return (
    <div className={styles.frame}>
      <nav className={styles.nav} aria-label={m.tabs_label()}>
        <p className={styles.wordmark}>{m.app_name()}</p>
        <ul className={styles.tabs}>
          {tabs.map((tab) => (
            <li key={tab.path}>
              <Link
                to={tab.path}
                className={styles.tab}
                activeOptions={{ exact: tab.path === '/' }}
              >
                {tab.name()}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <main className={styles.main}>
        <OfflineNotice />
        {opened.map((tab) => (
          <Activity key={tab.path} mode={tab === current ? 'visible' : 'hidden'}>
            <ViewTransition default="none" enter="auto" exit="auto">
              <Page path={tab.path} name={tab.name()} entries={entries}>
                <tab.Screen />
                <FetchAhead tabs={tabs} />
              </Page>
            </ViewTransition>
          </Activity>
        ))}
        {!current && (
          <Page key={path} path={path} name={name} above={above} entries={entries}>
            {Other ? (
              <>
                <Other params={match?.params as Record<string, string>} />
                <FetchAhead tabs={tabs} />
              </>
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
      </main>
    </div>
  );
}

/** After a change of page, focus goes to its heading, which says where one is. */
function useArrival(path: string, name: string, entranceRef: RefObject<boolean>) {
  const last = useRef(path);

  useLayoutEffect(() => {
    document.title = m.page_title({ page: name });
    if (last.current === path && !entranceRef.current) return;
    last.current = path;
    entranceRef.current = false;
    document.getElementById(headingId(path))?.focus({ preventScroll: true });
  }, [path, name, entranceRef]);
}

/** A screen under its heading. Whatever fails inside it leaves the tabs standing. */
function Page({
  path,
  name,
  above,
  entries,
  children,
}: {
  path: string;
  name: string;
  above?: Tab | undefined;
  entries: number;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [failures, setFailures] = useState(0);

  return (
    <div className={styles.page} data-page>
      <KeptPlace />
      {above && (
        <Link to={above.path} className={styles.above}>
          {m.back_to({ page: above.name() })}
        </Link>
      )}
      <h1 id={headingId(path)} className={styles.heading} tabIndex={-1}>
        {name}
      </h1>
      <CatchBoundary
        getResetKey={() => `${failures} ${entries}`}
        errorComponent={({ error }) =>
          error instanceof LoadFailure ? (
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
          )
        }
      >
        <Suspense fallback={<Waiting />}>{children}</Suspense>
      </CatchBoundary>
    </div>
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

/**
 * Fetches the code of every tab once the screen beside it has something to show. Until then
 * React runs no effect here, so nothing competes with what the owner is waiting for.
 */
function FetchAhead({ tabs }: { tabs: readonly Tab[] }) {
  useEffect(
    () =>
      whenIdle(() => {
        // A failure here is met, and said, when the tab is opened.
        for (const tab of tabs) tab.load?.().catch(() => {});
      }),
    [tabs],
  );

  return null;
}

/** One window scrolls for every tab, so each notes where it was and goes back there. */
function KeptPlace() {
  const place = useRef(0);

  // Effects of a hidden tab are cleaned up, and run again when it is shown.
  useLayoutEffect(() => {
    window.scrollTo(0, place.current);
    const note = () => {
      place.current = window.scrollY;
    };
    addEventListener('scroll', note, { passive: true });
    return () => removeEventListener('scroll', note);
  }, []);

  return null;
}
