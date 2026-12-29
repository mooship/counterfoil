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
