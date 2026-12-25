import { useSyncExternalStore } from 'react';
import { media } from '../design/media.ts';

const query = () => matchMedia(media.panes);

function subscribe(onChange: () => void) {
  const list = query();
  list.addEventListener('change', onChange);
  return () => list.removeEventListener('change', onChange);
}

/** For what CSS cannot say alone: whether a page can stand beside its list. */
export const useHasPanes = () => useSyncExternalStore(subscribe, () => query().matches);
