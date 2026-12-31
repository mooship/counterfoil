import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

/** What a write, a deletion or a library that is no longer this one's does to a list. */
const overtaking = new Set(['invalidate', 'setState', 'removed']);

/**
 * Keeps what was kept from last time as it is drawn, until a scroll, a navigation or a press on
 * what offers the new, so that what arrives moves nothing under a finger (SPEC.md 12). What a
 * write or a deletion overtakes is let go at once. Returns the copy while it is kept still, and
 * how to let go once something else has arrived.
 */
export function useStill<Value>(values: Value[], isCopy: boolean) {
  const client = useQueryClient();
  const [still, setStill] = useState(() => (isCopy ? values : undefined));
  const isStill = still !== undefined;
  const isGone = useRef(false);

  useEffect(() => {
    if (!isStill) return;
    isGone.current = false;
    const letGo = () => setStill(undefined);
    addEventListener('scroll', letGo, { passive: true });
    const stop = client.getQueryCache().subscribe((event) => {
      const how = event.type === 'updated' ? event.action.type : event.type;
      if (event.query.queryKey[0] === 'stubs' && overtaking.has(how)) letGo();
    });
    return () => {
      removeEventListener('scroll', letGo);
      stop();
      isGone.current = true;
      // Still gone a moment later: the screen was left, and is not only being set up again.
      queueMicrotask(() => isGone.current && letGo());
    };
  }, [isStill, client]);

  const isOutdated = still?.some((value, at) => value !== values[at]);
  return { still, release: isOutdated ? () => setStill(undefined) : undefined };
}
