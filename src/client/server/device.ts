/** Forgets everything that this app has kept in the browser, the chosen theme among it. */
export function clearDevice(): void {
  document.documentElement.removeAttribute('data-theme');
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    // Storage that cannot be reached holds nothing to clear.
  }
}

const LEAVING = 'counterfoil-leaving';

/**
 * Notes that the owner is signing out, until nothing is left here. If the app is closed before
 * that, the next start finishes it and shows nothing first. Apart from the database, which may
 * be what would not be cleared.
 */
export function noteLeaving(isLeaving: boolean): void {
  try {
    if (isLeaving) localStorage.setItem(LEAVING, 'yes');
    else localStorage.removeItem(LEAVING);
  } catch {
    // Without it, the server's answer at the next start says that nobody is signed in.
  }
}

export function wasLeaving(): boolean {
  try {
    return localStorage.getItem(LEAVING) !== null;
  } catch {
    return false;
  }
}
