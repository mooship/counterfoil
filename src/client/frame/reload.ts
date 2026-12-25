/** A module of its own, so that a test can stand in for the browser leaving the page. */
export function reloadPage(): void {
  location.reload();
}
