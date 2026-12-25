import { useSyncExternalStore } from 'react';
import { media } from '../design/media.ts';

const query = () => matchMedia(media.wide);

function subscribe(onChange: () => void) {
  const list = query();
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/** For what CSS cannot say alone: which pages there are. */
export const useIsWide = () => useSyncExternalStore(subscribe, () => query().matches);
