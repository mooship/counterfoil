import { useEffect, useEffectEvent, useState } from 'react';
import { useSettled } from './use-settled.ts';

/** How long a fetch may take before that is said. */
const SLOW_AFTER = 500;

/**
 * Code that is not fetched until it is about to be used, such as a sheet and its controls, so
 * that it does not weigh on showing the library. A failure is kept here, or it would take the
 * screen.
 */
export function useFetched<Value>(isOpen: boolean, fetch: () => Promise<Value>) {
  const [fetched, setFetched] = useState<{ value: Value }>();
  const [hasFailed, setHasFailed] = useState(false);

  function load() {
    setHasFailed(false);
    fetch().then(
      (value) => setFetched({ value }),
      () => setHasFailed(true),
    );
  }

  // Asked for by the history too, which no press of a button goes with.
  const isWanted = isOpen && !fetched;
  const loadWanted = useEffectEvent(load);
  useEffect(() => {
    if (isWanted) loadWanted();
  }, [isWanted]);

  const waiting = isWanted && !hasFailed ? 'waiting' : '';
  const isSlow = useSettled(waiting, SLOW_AFTER) === 'waiting' && waiting === 'waiting';

  return {
    value: fetched?.value,
    /** Ahead of a press: on a pointer over the button, or focus on it. */
    prepare: () => {
      if (!fetched) load();
    },
    isSlow,
    hasFailed: isWanted && hasFailed,
  };
}
