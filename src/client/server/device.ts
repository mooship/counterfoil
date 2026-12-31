/*
 * A mark that this device was signed in when the app was last open, which public/theme.js reads
 * too. It names nobody and nothing, and is never sent. It decides only what is drawn while the
 * server is asked, and never counts as being signed in.
 */
const MARK = 'signed-in';
const VALUE = 'yes';

export function wasSignedIn(): boolean {
  try {
    return localStorage.getItem(MARK) === VALUE;
  } catch {
    return false;
  }
}

export function rememberSignIn(): void {
  try {
    localStorage.setItem(MARK, VALUE);
  } catch {
    // The next opening then waits for the server.
  }
}

export function forgetSignIn(): void {
  try {
    localStorage.removeItem(MARK);
  } catch {
    // Storage that cannot be reached holds no mark.
  }
}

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

/**
 * A mark that what is kept here is being cleared, until it is. Apart from the database, which
 * may be what would not be cleared.
 */
const LEAVING = 'counterfoil-leaving';

export function noteLeaving(isLeaving: boolean, why: 'yes' | 'sign-out' = 'yes'): void {
  try {
    if (isLeaving) localStorage.setItem(LEAVING, why);
    else localStorage.removeItem(LEAVING);
  } catch {
    // Storage that cannot be reached holds no mark, and no sign-in either.
  }
}

/** Why it was being cleared, or null where it was not. */
export function wasLeaving(): string | null {
  try {
    return localStorage.getItem(LEAVING);
  } catch {
    return null;
  }
}
