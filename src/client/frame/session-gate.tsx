import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { m } from '../paraglide/messages.js';
import { leaveSession, resetFailed, sessionQuery } from '../server/queries.ts';
import { fetchWithSession, onSessionEnded } from '../server/session.ts';
import { announceSignOut, onSignedOutElsewhere } from '../server/sign-out-channel.ts';
import * as page from '../sign-in/page.css.ts';
import { signOut } from '../sign-in/requests.ts';
import { UnreachablePage } from '../sign-in/unreachable-page.tsx';
import { Frame } from './frame.tsx';
import type { Tab } from './tabs.ts';

// Whoever is signed in does not wait for it.
const SignInPage = lazy(async () => ({
  default: (await import('../sign-in/sign-in-page.tsx')).SignInPage,
}));

/**
 * Sign-in stands in front of the page that was asked for, at its address, so there is no
 * address to return to that anyone could tamper with. When a session ends by itself, the frame
 * is only hidden, and keeps what was typed into it.
 */
export function SessionGate({ tabs }: { tabs: readonly Tab[] }) {
  const client = useQueryClient();
  const { data: session, isFetching, refetch } = useQuery(sessionQuery);
  // Set by signing in, and taken by the frame, which then moves focus to its heading.
  const entranceRef = useRef(false);
  // Counts the sign-ins, so that what was refused before one is drawn afresh after it.
  const [entries, setEntries] = useState(0);
  // Once someone has been in, sign-in comes in place of what they were doing, and takes focus.
  const [hasBeenIn, setHasBeenIn] = useState(session === 'in');
  if (session === 'in' && !hasBeenIn) setHasBeenIn(true);
  useSessionWatch();

  function enter() {
    entranceRef.current = true;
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

  if (session === undefined) {
    return isFetching ? (
      <main className={page.page}>
        <p className={page.waiting}>{m.waiting_session()}</p>
      </main>
    ) : (
      <UnreachablePage onRetry={() => refetch()} />
    );
  }

  return (
    <>
      {session !== 'out' && (
        <Activity mode={session === 'in' ? 'visible' : 'hidden'}>
          <Frame tabs={tabs} entries={entries} entranceRef={entranceRef} />
        </Activity>
      )}
      {session !== 'in' && (
        <Suspense>
          <SignInPage
            hasEnded={session === 'ended'}
            takesFocus={hasBeenIn}
            onSignedIn={enter}
            onClear={session === 'ended' ? clear : undefined}
          />
        </Suspense>
      )}
    </>
  );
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
