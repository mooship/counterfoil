import { useEffect, useEffectEvent, useState } from 'react';
import { useSettled } from '../screens/use-settled.ts';

/** How long a part may take to come before that is said. */
const SLOW_AFTER = 500;

/**
 * Code that is not fetched until it is about to be used, so that it does not weigh on showing
 * the library. A failure is kept here, or it would take the screen.
 */
export function usePart<Part>(load: () => Promise<Part>, isWanted: boolean) {
  const [loaded, setLoaded] = useState<{ part: Part }>();
  const [hasFailed, setHasFailed] = useState(false);

  function fetchPart() {
    setHasFailed(false);
    load().then(
      (part) => setLoaded({ part }),
      () => setHasFailed(true),
    );
  }

  // Asked for by the history too, which no press of a button goes with.
  const isNeeded = isWanted && !loaded;
  const fetchNeeded = useEffectEvent(fetchPart);
  useEffect(() => {
    if (isNeeded) fetchNeeded();
  }, [isNeeded]);

  const waiting = isNeeded && !hasFailed ? 'waiting' : '';
  const isSlow = useSettled(waiting, SLOW_AFTER) === 'waiting' && waiting === 'waiting';

  return {
    part: loaded?.part,
    /** Ahead of a press: on a pointer over what opens it, or focus on it. */
    prepare: () => {
      if (!loaded) fetchPart();
    },
    isSlow,
    hasFailed: isNeeded && hasFailed,
  };
}
