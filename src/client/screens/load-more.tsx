import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { visuallyHidden } from '../design/visually-hidden.css.ts';
import { m } from '../paraglide/messages.js';
import * as styles from './stubs.css.ts';

/** Those of the list that this is the end of. */
const titleLinks = (end: Element | null) => [
  ...(end?.parentElement?.querySelectorAll<HTMLElement>('article a[href]') ?? []),
];

/**
 * Fetches the next page as the end comes near, and has a button that does the same for a
 * keyboard or a screen reader. A page that failed is asked for again only by hand. What a press
 * brings comes above the button, so focus goes to the first title of it, where one reads on.
 */
export function LoadMore({
  hasMore,
  isLoading,
  hasFailed,
  onLoad,
  isComing,
  more = m.load_more(),
  done = m.load_done(),
}: {
  hasMore: boolean;
  isLoading: boolean;
  hasFailed: boolean;
  onLoad: () => void;
  /** More is on its way, which is said at the end of the list. */
  isComing: boolean;
  /** What the button says, where there is more than one list on a screen. */
  more?: string;
  done?: string;
}) {
  const place = useRef<HTMLDivElement>(null);
  // Stays while it has focus, which would otherwise fall to the top of the page.
  const [isHeld, setHeld] = useState(false);
  const isWatching = hasMore && !isLoading && !hasFailed;
  /** The links to titles that there were when more was asked for, until it is here. */
  const before = useRef<ReadonlySet<Element>>(null);

  // After any change, as what was held back arrives without the button being pressed again.
  useEffect(() => {
    const had = before.current;
    if (!had || isLoading) return;
    const added = titleLinks(place.current).find((link) => !had.has(link));
    if (!added && hasMore && !hasFailed) return;
    // Moved on by itself in the meantime, one is left where one is.
    if (added && place.current?.contains(document.activeElement)) added.focus();
    before.current = null;
  });

  // What is in a status as that arrives is often not announced, so it arrives empty.
  const [isThere, setThere] = useState(false);
  useEffect(() => setThere(true), []);
  const isSaid = isThere && isComing;

  useEffect(() => {
    if (!isWatching || !place.current) return;
    const observer = new IntersectionObserver(
      (entries) => entries.some((entry) => entry.isIntersecting) && onLoad(),
      // A screen ahead of where the end is.
      { rootMargin: '100%' },
    );
    observer.observe(place.current);
    return () => observer.disconnect();
  }, [isWatching, onLoad]);

  const isShown = hasMore || isHeld;
  // One element whether there is a button or not, so that the status in it is never a new one.
  return (
    <div ref={place} className={isShown || isSaid ? styles.more : visuallyHidden}>
      {hasFailed && (
        <p role="alert" className={styles.quiet}>
          {m.load_failed()}
        </p>
      )}
      {isShown && (
        <Button
          kind="quiet"
          pending={isLoading}
          onClick={() => {
            if (!hasMore) return;
            before.current = new Set(titleLinks(place.current));
            onLoad();
          }}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          {hasMore ? more : done}
        </Button>
      )}
      {/* Below the button, which so stays where it was pressed. */}
      <p role="status" className={isSaid ? styles.coming : visuallyHidden}>
        {isSaid && m.loading()}
      </p>
    </div>
  );
}
