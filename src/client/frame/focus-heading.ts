/**
 * For when what had focus is about to go. The heading of the page it was in takes it, or focus
 * would fall to the top of the document.
 */
export function focusPageHeading(from: Element): void {
  from.closest('[data-page]')?.querySelector('h1')?.focus({ preventScroll: true });
}
