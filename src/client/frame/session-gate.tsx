import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { Activity, Suspense, useEffect, useRef, useState } from 'react';
import { m } from '../paraglide/messages.js';
import { sessionQuery } from '../server/queries.ts';
import { onSessionEnded } from '../server/session.ts';
import * as page from '../sign-in/page.css.ts';
import { SignInPage } from '../sign-in/sign-in-page.tsx';
import { Frame } from './frame.tsx';
import type { Tab } from './tabs.ts';

/**
 * Sign-in stands in front of the page that was asked for, at its address, so there is no
 * address to return to that anyone could tamper with. When a session ends, the frame is only
 * hidden, and keeps what was typed into it.
 */
export function SessionGate({ tabs }: { tabs: readonly Tab[] }) {
  return (
    <Suspense
      fallback={
        <main className={page.page}>
          <p className={page.waiting}>{m.waiting_session()}</p>
        </main>
      }
    >
      <Gate tabs={tabs} />
    </Suspense>
  );
}

function Gate({ tabs }: { tabs: readonly Tab[] }) {
  const client = useQueryClient();
  const { data: session } = useSuspenseQuery(sessionQuery);
  // Set by signing in, and taken by the frame, which then moves focus to its heading.
  const entranceRef = useRef(false);
  // Once someone has been in, sign-in comes in place of what they were doing, and takes focus.
  const [hasBeenIn, setHasBeenIn] = useState(session === 'in');
  if (session === 'in' && !hasBeenIn) setHasBeenIn(true);

  useEffect(
    () =>
      onSessionEnded(() =>
        client.setQueryData(sessionQuery.queryKey, (now) => (now === 'in' ? 'ended' : now)),
      ),
    [client],
  );

  function enter() {
    entranceRef.current = true;
    client.setQueryData(sessionQuery.queryKey, 'in');
    // What was refused is asked for again.
    client.resetQueries({
      predicate: ({ queryKey, state }) => queryKey[0] !== 'session' && state.status === 'error',
    });
  }

  return (
    <>
      {session !== 'out' && (
        <Activity mode={session === 'in' ? 'visible' : 'hidden'}>
          <Frame tabs={tabs} entranceRef={entranceRef} />
        </Activity>
      )}
      {session !== 'in' && (
        <SignInPage hasEnded={session === 'ended'} takesFocus={hasBeenIn} onSignedIn={enter} />
      )}
    </>
  );
}
