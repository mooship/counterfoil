import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/button.tsx';
import { m } from '../paraglide/messages.js';
import * as styles from './stubs.css.ts';

/**
 * Fetches the next page as the end comes near, and has a button that does the same for a
 * keyboard or a screen reader. A page that failed is asked for again only by hand.
 */
export function LoadMore({
  hasMore,
  isLoading,
  hasFailed,
  onLoad,
}: {
  hasMore: boolean;
  isLoading: boolean;
  hasFailed: boolean;
  onLoad: () => void;
}) {
  const place = useRef<HTMLDivElement>(null);
  // Stays while it has focus, which would otherwise fall to the top of the page.
  const [isHeld, setHeld] = useState(false);
  const isWatching = hasMore && !isLoading && !hasFailed;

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

  if (!hasMore && !isHeld) return null;
  return (
    <div ref={place} className={styles.more}>
      {hasFailed && (
        <p role="alert" className={styles.quiet}>
          {m.load_failed()}
        </p>
      )}
      <Button
        kind="quiet"
        pending={isLoading}
        onClick={() => hasMore && onLoad()}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        {hasMore ? m.load_more() : m.load_done()}
      </Button>
    </div>
  );
}
