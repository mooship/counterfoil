import { type ReactNode, useSyncExternalStore } from 'react';

/*
 * The place where "Update ready" is said. Apart from the rest of the update flow, which is
 * fetched once the library is drawn, so that the first load carries next to nothing.
 */
let shown: ReactNode = null;
let changed = () => {};

export function showUpdate(notice: ReactNode): void {
  shown = notice;
  changed();
}

/** One frame draws it, so there is one to tell. */
function subscribe(listener: () => void) {
  changed = listener;
  return () => {};
}

/** In the page before there is anything to say, so that what comes into it is announced. */
export function UpdateSlot() {
  return <div role="status">{useSyncExternalStore(subscribe, () => shown)}</div>;
}
