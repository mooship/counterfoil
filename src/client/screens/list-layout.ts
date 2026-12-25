/* Whether the owner looks at whole stubs or at rows of them, kept on the device until sign-out. */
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
