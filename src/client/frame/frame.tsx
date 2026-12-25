import { useQueryClient } from '@tanstack/react-query';
import { CatchBoundary, Link, useRouterState } from '@tanstack/react-router';
import {
  Activity,
  type ReactNode,
  type RefObject,
  Suspense,
  useDeferredValue,
  useLayoutEffect,
  useRef,
  useState,
  ViewTransition,
} from 'react';
import { m } from '../paraglide/messages.js';
import { LoadFailure, resetFailed } from '../server/queries.ts';
import { OfflineNotice, Problem, Waiting } from '../states/states.tsx';
import * as styles from './frame.css.ts';
import type { Tab } from './tabs.ts';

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
  const name = current?.name() ?? m.missing_title();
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
                activeOptions={{ exact: true }}
                // Each tab keeps its own place.
                resetScroll={false}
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
              </Page>
            </ViewTransition>
          </Activity>
        ))}
        {!current && (
          <Page path={path} name={name} entries={entries}>
            <Link to="/" className={styles.link}>
              {m.missing_back()}
            </Link>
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
  entries,
  children,
}: {
  path: string;
  name: string;
  entries: number;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [failures, setFailures] = useState(0);

  return (
    <div className={styles.page} data-page>
      <KeptPlace />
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
            // Such as the code of a screen that did not arrive, which only a new page asks for again.
            <Problem
              message={m.problem_screen()}
              action={m.reload()}
              onAction={() => location.reload()}
            />
          )
        }
      >
        <Suspense fallback={<Waiting />}>{children}</Suspense>
      </CatchBoundary>
    </div>
  );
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
