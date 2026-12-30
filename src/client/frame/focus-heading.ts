/**
 * For when what had focus is about to go. The heading of the page it was in takes it, or focus
 * would fall to the top of the document.
 */
export function focusPageHeading(from: Element): void {
  from.closest('[data-page]')?.querySelector('h1')?.focus({ preventScroll: true });
}

/** The one of the page that is shown, as the tabs that are kept have theirs too. */
export function pageHeading(): HTMLElement | null {
  const headings = document.querySelectorAll<HTMLElement>('[data-page] > h1');
  return [...headings].find((heading) => heading.checkVisibility()) ?? null;
}
