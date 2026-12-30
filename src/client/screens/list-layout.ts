import type { StubOrder } from '#domain/stub-order.ts';

/*
 * How the owner looks at the library, kept on the device until sign-out: whole stubs or rows of
 * them, and in what order what was watched comes.
 */
export type ListLayout = 'grid' | 'list';

const KEY = 'layout';

export function readLayout(): ListLayout {
  try {
    return localStorage.getItem(KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function keepLayout(layout: ListLayout): void {
  try {
    localStorage.setItem(KEY, layout);
  } catch {
    // It lasts until the page is closed.
  }
}

const ORDER_KEY = 'watched-order';

export function readOrder(): StubOrder {
  try {
    const kept = localStorage.getItem(ORDER_KEY);
    return kept === 'rating' || kept === 'name' ? kept : 'latest';
  } catch {
    return 'latest';
  }
}

export function keepOrder(order: StubOrder): void {
  try {
    localStorage.setItem(ORDER_KEY, order);
  } catch {
    // It lasts until the page is closed.
  }
}

const TOP_KEY = 'library-top';

/** Whether the library opened on what was watched, with nothing in progress above it. */
export function readStartsWatched(): boolean {
  try {
    return localStorage.getItem(TOP_KEY) === 'watched';
  } catch {
    return false;
  }
}

/** For what is drawn before the library has come the next time, which is higher with its sort. */
export function keepStartsWatched(startsWatched: boolean): void {
  try {
    localStorage.setItem(TOP_KEY, startsWatched ? 'watched' : 'in progress');
  } catch {
    // The next opening then draws what it would for something in progress.
  }
}
