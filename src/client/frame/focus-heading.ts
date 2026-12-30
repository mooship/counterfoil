/**
 * For when what had focus is about to go. The heading of the page it was in takes it, or focus
 * would fall to the top of the document.
 */
export function focusPageHeading(from: Element): void {
  from.closest('[data-page]')?.querySelector('h1')?.focus({ preventScroll: true });
}

/**
 * The heading of `pane`, if that is shown, or else of the last page that is: an open title
 * stands after the list that it is beside. The tabs that are kept have headings too.
 */
export function pageHeading(pane?: Element | null): HTMLElement | null {
  const shown = (from: ParentNode, selector: string) =>
    [...from.querySelectorAll<HTMLElement>(selector)].filter((each) => each.checkVisibility());
  return (pane && shown(pane, 'h1')[0]) || (shown(document, '[data-page] h1').at(-1) ?? null);
}
