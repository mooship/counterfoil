import { onlineManager } from '@tanstack/react-query';
import { type ReactNode, useRef, useSyncExternalStore } from 'react';
import { Button } from '../components/button.tsx';
import { BlankStub } from '../components/stub.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { focusPageHeading } from '../frame/focus-heading.ts';
import { m } from '../paraglide/messages.js';
import { LibraryBlanks } from './library-blanks.tsx';
import * as styles from './states.css.ts';

/** Whether the browser believes that it has a connection. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
  );
}

/** How far the last one had come, for one that takes its place at once. */
let carried = 0;

/** As the app opens on a device that was signed in: what waits is there with the frame. */
let isOpening = false;

export function setOpening(now: boolean): void {
  isOpening = now;
}

/**
 * A page that arrives may have parts that wait in turn. What is drawn for them goes on from what
 * was drawn for the page, and does not go away to come back.
 */
function carryOn(status: HTMLElement | null) {
  const appearing = status?.getAnimations()[0];
  if (!appearing) return;
  if (isOpening) appearing.finish();
  else if (carried > 0) appearing.currentTime = carried;
  return () => {
    carried = Number(appearing.currentTime);
    // React puts the next in place in the same go. Anything later is a wait of its own.
    queueMicrotask(() => {
      carried = 0;
    });
  };
}

/**
 * What stands where a screen will be, or with `drawn` where a page or a part of one will: blank
 * tickets, and the words for whoever cannot see them. Offline it would wait for ever, so it says
 * that instead.
 */
export function Waiting({
  drawn,
  room,
}: {
  drawn?: keyof typeof styles.drawn;
  /** What a ticket will say, where that is known: it is drawn as high, with nothing to be seen. */
  room?: string;
}) {
  // Which holds elements, as a paragraph may not.
  const Status = drawn === 'library' || drawn === 'ticket' ? 'div' : 'p';
  return useIsOnline() ? (
    <Status ref={carryOn} role="status" className={drawn ? styles.drawn[drawn] : styles.waiting}>
      <span className={drawn && visuallyHidden}>{m.loading()}</span>
      {drawn === 'library' && <LibraryBlanks />}
      {drawn === 'ticket' && (
        <BlankStub>
          <p className={styles.unseen} aria-hidden="true">
            {room}
          </p>
        </BlankStub>
      )}
    </Status>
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
export function OfflineNotice({ aged }: { aged?: string | undefined }) {
  const isOnline = useIsOnline();
  return (
    <p role="status" className={styles.offline}>
      {!isOnline && <span className={styles.notice}>{aged ?? m.offline_notice()}</span>}
    </p>
  );
}

/**
 * Says quietly that there is something newer than what is shown, over the page, so that nothing
 * moves for it. In the page before there is anything to say, so that it is announced.
 */
export function UpdatedNotice({ onShow }: { onShow: (() => void) | undefined }) {
  return (
    <p role="status" className={styles.updated}>
      {onShow && (
        <Button kind="quiet" onClick={onShow}>
          {m.updated_show()}
        </Button>
      )}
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
