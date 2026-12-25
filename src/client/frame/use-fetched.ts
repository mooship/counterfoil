import { useEffect, useEffectEvent, useState } from 'react';
import { m } from '../paraglide/messages.js';
import { reloadPage } from './reload.ts';
import { useSettled } from './use-settled.ts';

/*
 * Any field for words with something in it, not only one that was seen being typed into, which
 * would miss what was typed before anything watched. A search is not meant to be kept.
 */
const WORDS = 'textarea, [type=text], input:not([type])';

/** Whether to reload: asked of the owner where words may be lost. */
export function mayReload(): boolean {
  const fields = [...document.querySelectorAll<HTMLInputElement>(WORDS)];
  return fields.every(({ value }) => value === '') || window.confirm(m.reload_unsaved());
}

/** How long a fetch may take before that is said. */
const SLOW_AFTER = 500;

/**
 * Code that is not fetched until it is about to be used, so that it does not weigh on showing
 * the library. A failure is kept here, or it would take the screen.
 */
export function useFetched<Value>(isOpen: boolean, fetch: () => Promise<Value>) {
  // Nothing here is costly to make again, and the compiler's cache for it weighs on the first load.
  'use no memo';
  const [fetched, setFetched] = useState<{ value: Value }>();
  const [hasFailed, setHasFailed] = useState(false);
  const [hasRetried, setHasRetried] = useState(false);

  function load() {
    setHasFailed(false);
    fetch().then(
      (value) => setFetched({ value }),
      () => setHasFailed(true),
    );
  }

  // Asked for by what is on screen, or by the history, which no press of a button goes with.
  const isWanted = isOpen && !fetched;
  const loadWanted = useEffectEvent(load);
  useEffect(() => {
    if (isWanted) loadWanted();
  }, [isWanted]);

  const waiting = isWanted && !hasFailed ? 'waiting' : '';
  const isSlow = useSettled(waiting, SLOW_AFTER) === 'waiting' && waiting === 'waiting';

  // A browser may answer for a file that once failed without asking again, and a deployment may
  // have removed it, so that only a new page can work. Offline that could not either.
  const mustReload = hasFailed && hasRetried && navigator.onLine;

  /** For the button under what is said to have failed. */
  function retry() {
    if (!mustReload) {
      setHasRetried(true);
      load();
    } else if (mayReload()) {
      reloadPage();
    }
  }

  return {
    value: fetched?.value,
    retry,
    retryLabel: mustReload ? m.reload() : m.try_again(),
    /** Ahead of a press, or at one which opens what is fetched. */
    prepare: () => {
      if (!fetched) load();
    },
    isSlow,
    hasFailed: isWanted && hasFailed,
  };
}
