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
