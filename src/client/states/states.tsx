import { onlineManager } from '@tanstack/react-query';
import { type ReactNode, useRef, useSyncExternalStore } from 'react';
import { Button } from '../components/button.tsx';
import { BlankStub } from '../components/stub.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { focusPageHeading } from '../frame/focus-heading.ts';
import { m } from '../paraglide/messages.js';
import * as styles from './states.css.ts';

/** Whether the browser believes that it has a connection. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
  );
}

/**
 * What stands where a screen will be, or with `drawn` where a page or a part of one will: blank
 * tickets, and the words for whoever cannot see them. Offline it would wait for ever, so it says
 * that instead.
 */
export function Waiting({ drawn }: { drawn?: 'page' | 'part' | 'list' }) {
  return useIsOnline() ? (
    <p role="status" className={drawn ? styles.drawn[drawn] : styles.waiting}>
      <span className={drawn && visuallyHidden}>{m.loading()}</span>
    </p>
  ) : (
    <p role="status" className={styles.quiet}>
      {m.offline_nothing()}
    </p>
  );
}

/** A screen that failed, with a way to try again. */
export function Problem({
  message,
  action,
  onAction,
}: {
  message: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className={styles.panel}>
      <div role="alert" className={styles.words}>
        <h2 className={styles.heading}>{m.problem_title()}</h2>
        <p>{message}</p>
      </div>
      <Button kind="quiet" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

/** Said above every screen while there is no connection. */
export function OfflineNotice() {
  return (
    <p role="status" className={styles.offline}>
      {!useIsOnline() && <span className={styles.notice}>{m.offline_notice()}</span>}
    </p>
  );
}

/**
 * What is shown was loaded before, and could not be loaded again. It is in the page before there
 * is anything to say, so that what comes into it is announced, and stays in view.
 */
export function StaleNotice({ isStale, onRetry }: { isStale: boolean; onRetry: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  // Offline there is a notice of its own, and nothing to try.
  const isSaid = useIsOnline() && isStale;
  function retry() {
    if (place.current) focusPageHeading(place.current);
    onRetry();
  }

  return (
    <div ref={place} className={isSaid ? styles.stale : styles.unsaid}>
      <p role="status">{isSaid && m.stale_notice()}</p>
      {isSaid && (
        <Button kind="quiet" onClick={retry}>
          {m.try_again()}
        </Button>
      )}
    </div>
  );
}

/** A screen with nothing in it yet, which says what will be there. */
export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.panel}>
      <BlankStub>
        <div className={styles.words}>
          <h2 className={styles.heading}>{title}</h2>
          {children}
        </div>
      </BlankStub>
    </div>
  );
}
