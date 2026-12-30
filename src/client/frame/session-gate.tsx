import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, type RefObject, useEffect, useRef, useState } from 'react';
import { m } from '../paraglide/messages.js';
import { forgetAhead } from '../server/ahead.ts';
import { forgetSignIn, rememberSignIn, wasSignedIn } from '../server/device.ts';
import { dropLibrary, leaveSession, resetFailed, sessionQuery } from '../server/queries.ts';
import { fetchWithSession, onSessionEnded } from '../server/session.ts';
import { announceSignOut, onSignedOutElsewhere } from '../server/sign-out-channel.ts';
import * as page from '../sign-in/page.css.ts';
import { signOut } from '../sign-in/requests.ts';
import { UnreachablePage } from '../sign-in/unreachable-page.tsx';
import { setOpening } from '../states/states.tsx';
import { Frame } from './frame.tsx';
import { loadSignInPage } from './load-sign-in-page.ts';
import type { Tab } from './tabs.ts';
import { SLOW_AFTER, useFetched } from './use-fetched.ts';

/**
 * Sign-in stands in front of the page that was asked for, at its address, so there is no
 * address to return to that anyone could tamper with. When a session ends by itself, the frame
 * is only hidden, and keeps what was typed into it.
 *
 * On a device that was signed in last time, the frame is drawn while the server is still asked,
 * with nothing of the library in it (server/session.ts).
 */
export function SessionGate({ tabs }: { tabs: readonly Tab[] }) {
  const client = useQueryClient();
  const { data: session, isFetching, refetch } = useQuery(sessionQuery);
  // Set by signing in, and taken by the frame, which then moves focus to its heading.
  const entranceRef = useRef(false);
  // Counts the sign-ins, so that what was refused before one is drawn afresh after it.
  const [entries, setEntries] = useState(0);
  const mayOpenAtOnce = useOpeningAtOnce();
  const isChecking = session === undefined && isFetching;
  // Drawn at the same place as when in, so that the answer does not make it anew.
  const isIn = session === 'in' || (isChecking && mayOpenAtOnce);
  // Once the frame has been there, what takes its place takes focus.
  const [hasBeenIn, setHasBeenIn] = useState(isIn);
  if (isIn && !hasBeenIn) setHasBeenIn(true);
  useSessionWatch();
  useKeptMark(session);
  // Whoever is signed in does not wait for it.
  const signInPage = useFetched(session === 'out' || session === 'ended', loadSignInPage);
  // So does what comes after a wait that was seen, or after a failure.
  const hasWaited = useHasWaited(
    !isIn && (session === undefined ? isChecking : !signInPage.value),
    (session === undefined && !isIn && !isChecking) || signInPage.hasFailed,
    entranceRef,
  );

  function enter() {
    entranceRef.current = true;
    // Asked for before this sign-in, so a refusal among it says nothing of this session.
    forgetAhead();
    // After a no, what was asked for beside the check is still there, and will not be answered.
    if (session === 'out') dropLibrary(client);
    resetFailed(client);
    setEntries((count) => count + 1);
    client.setQueryData(sessionQuery.queryKey, 'in');
  }

  async function clear() {
    // First what can be seen, which needs no server.
    leaveSession(client);
    announceSignOut();
    // Another tab may have signed in again since, with the same cookie.
    await signOut();
  }

  if (session === undefined && !isIn) {
    return isChecking ? (
      <main className={page.page}>
        <p role="status" className={page.waiting}>
          {m.waiting_session()}
        </p>
      </main>
    ) : (
      <UnreachablePage
        title={m.unreachable_title()}
        message={m.unreachable()}
        takesFocus
        onRetry={() => refetch()}
      />
    );
  }

  return (
    <>
      {(isIn || session === 'ended') && (
        <Activity mode={isIn ? 'visible' : 'hidden'}>
          <Frame
            tabs={tabs}
            entries={entries}
            entranceRef={entranceRef}
            isUnchecked={session === undefined}
          />
        </Activity>
      )}
      {!isIn &&
        (signInPage.value ? (
          <signInPage.value
            hasEnded={session === 'ended'}
            takesFocus={hasBeenIn || hasWaited}
            onSignedIn={enter}
            onClear={session === 'ended' ? clear : undefined}
          />
        ) : signInPage.hasFailed ? (
          // In its place, so that what is kept behind it stays.
          <UnreachablePage
            title={m.problem_title()}
            message={m.sign_in_failed()}
            takesFocus
            action={signInPage.retryLabel}
            onRetry={signInPage.retry}
          />
        ) : (
          <main className={page.page}>
            <p role="status" className={page.waiting}>
              {m.loading()}
            </p>
          </main>
        ))}
    </>
  );
}

/**
 * Whether, at any time so far, a wait was long enough to be seen, or something failed. A frame
 * that is drawn after that is told through `entranceRef`, at once: the answer can come before
 * anything is drawn again.
 */
function useHasWaited(
  isWaiting: boolean,
  hasFailed: boolean,
  entranceRef: RefObject<boolean>,
): boolean {
  const [hasWaited, setHasWaited] = useState(false);
  if (!hasWaited && hasFailed) setHasWaited(true);
  useEffect(() => {
    if (hasFailed) entranceRef.current = true;
  }, [hasFailed, entranceRef]);
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setTimeout(() => {
      entranceRef.current = true;
      setHasWaited(true);
    }, SLOW_AFTER);
    return () => clearTimeout(timer);
  }, [isWaiting, entranceRef]);
  return hasWaited;
}

/**
 * Whether this device was signed in last time, and is not offline. Read once, as the gate is
 * made. The check is then started here, before the frame and its requests are drawn, so that
 * their answers are held for it.
 */
function useOpeningAtOnce(): boolean {
  const client = useQueryClient();
  const [mayOpen] = useState(() => {
    const is = wasSignedIn() && navigator.onLine;
    if (is) client.prefetchQuery(sessionQuery);
    setOpening(is && client.getQueryData(sessionQuery.queryKey) === undefined);
    return is;
  });
  // After what was drawn with the frame, every wait is patient again.
  useEffect(() => setOpening(false), []);
  return mayOpen;
}

/** Keeps the mark for the next opening in step with what the server has said. */
function useKeptMark(session: string | undefined) {
  useEffect(() => {
    if (session === 'in') rememberSignIn();
    else if (session !== undefined) forgetSignIn();
  }, [session]);
}

/** Learns of a session that ended: from a refusal, from another tab, or by asking on return. */
function useSessionWatch() {
  const client = useQueryClient();

  useEffect(() => {
    const check = () => {
      if (client.getQueryData(sessionQuery.queryKey) !== 'in') return;
      // A refusal is heard below. No answer at all says nothing about the session.
      fetchWithSession('/api/sessions').catch(() => {});
    };
    const shown = (event: PageTransitionEvent) => event.persisted && check();
    addEventListener('focus', check);
    addEventListener('pageshow', shown);
    const stopRefusals = onSessionEnded(() =>
      client.setQueryData(sessionQuery.queryKey, (now) => (now === 'in' ? 'ended' : now)),
    );
    const stopOthers = onSignedOutElsewhere(() => leaveSession(client));
    return () => {
      removeEventListener('focus', check);
      removeEventListener('pageshow', shown);
      stopRefusals();
      stopOthers();
    };
  }, [client]);
}
