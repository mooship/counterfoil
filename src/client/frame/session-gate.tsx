import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, useEffect, useRef, useState } from 'react';
import { ownerNow, readHeld, useIsKept, useIsLeft, useQueue } from '../offline/queue.ts';
import { useOffline } from '../offline/start.ts';
import { m } from '../paraglide/messages.js';
import { noteLeaving } from '../server/device.ts';
import {
  checkSession,
  endSession,
  leaveSession,
  resetFailed,
  sessionQuery,
  useShownLibrary,
} from '../server/queries.ts';
import { messageFor } from '../server/refusals.ts';
import { onSessionEnded } from '../server/session.ts';
import { announceSignOut, onSignedOutElsewhere } from '../server/sign-out-channel.ts';
import * as page from '../sign-in/page.css.ts';
import { RequestFailed, signOut } from '../sign-in/requests.ts';
import { UnreachablePage } from '../sign-in/unreachable-page.tsx';
import { Frame } from './frame.tsx';
import { loadSignInPage } from './load-sign-in-page.ts';
import type { Tab } from './tabs.ts';
import { useFetched } from './use-fetched.ts';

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
  useOffline(session);
  const library = useShownLibrary();
  const unsent = useQueue().length;
  const isKept = useIsKept();
  const isLeft = useIsLeft();
  // Whoever is signed in does not wait for it.
  const signInPage = useFetched(session === 'out' || session === 'ended', loadSignInPage);

  /** Shows nothing that was kept here before it is known to be this owner's. */
  async function enter() {
    const owner = await checkSession(client);
    if (!owner) {
      const code = 'not_signed_in';
      throw new RequestFailed({ code, message: messageFor({ code, message: '' }) });
    }
    noteLeaving(false);
    entranceRef.current = true;
    resetFailed(client);
    setEntries((count) => count + 1);
    client.setQueryData(sessionQuery.queryKey, 'in');
  }

  async function clear() {
    const sessionId = ownerNow()?.sessionId;
    // First what can be seen, which needs no server.
    const cleared = leaveSession(client, sessionId);
    // Said by the page itself, which then offers to try again.
    await cleared.catch(() => {});
    announceSignOut(sessionId);
    // Another tab may have signed in again since, with the same cookie.
    await signOut();
  }

  if (session === undefined) {
    return isFetching ? (
      <main className={page.page}>
        <p className={page.waiting}>{m.waiting_session()}</p>
      </main>
    ) : (
      <UnreachablePage
        title={m.unreachable_title()}
        message={m.unreachable()}
        onRetry={() => refetch()}
      />
    );
  }

  return (
    <>
      {session !== 'out' && (
        <Activity mode={session === 'in' ? 'visible' : 'hidden'}>
          <Frame key={library} tabs={tabs} entries={entries} entranceRef={entranceRef} />
        </Activity>
      )}
      {session !== 'in' &&
        (signInPage.value ? (
          <signInPage.value
            hasEnded={session === 'ended'}
            takesFocus={hasBeenIn}
            onSignedIn={enter}
            onClear={session === 'ended' || isLeft ? clear : undefined}
            unsent={unsent}
            isUnread={!isKept}
            isLeft={isLeft}
          />
        ) : signInPage.hasFailed ? (
          // In its place, so that what is kept behind it stays.
          <UnreachablePage
            title={m.problem_title()}
            message={m.sign_in_failed()}
            takesFocus={hasBeenIn}
            action={signInPage.retryLabel}
            onRetry={signInPage.retry}
          />
        ) : (
          <main className={page.page}>
            <p className={page.waiting}>{m.loading()}</p>
          </main>
        ))}
    </>
  );
}

/** Learns of a session that ended: from a refusal, or from another tab. */
function useSessionWatch() {
  const client = useQueryClient();

  useEffect(() => {
    const stopRefusals = onSessionEnded(() => endSession(client));
    const stopOthers = onSignedOutElsewhere(async (sessionId) => {
      await readHeld();
      const owner = ownerNow();
      // Heard late, as by a tab that was frozen, after someone has signed in again.
      if (owner && owner.sessionId !== sessionId) await checkSession(client).catch(() => {});
      else await leaveSession(client, sessionId).catch(() => {});
    });
    return () => {
      stopRefusals();
      stopOthers();
    };
  }, [client]);
}
