/**
 * The strip that says what was done lies over the foot of the page. While it is there the window
 * keeps what has focus above it, however tall it is, which grows with the size of the text.
 */
export function keepClearOfStrip(foot: HTMLElement | null) {
  const strip = foot?.firstElementChild;
  if (!strip) return;
  const root = document.documentElement;
  let isThere = false;
  const observer = new ResizeObserver(() => {
    const { height, top } = strip.getBoundingClientRect();
    root.style.scrollPaddingBottom = height > 0 ? `${window.innerHeight - top}px` : '';
    // As it appears it may come over what already has the focus. Later changes of its size
    // leave the page where the person has scrolled it, and the browser sees to new focus.
    const focused = document.activeElement;
    const appeared = height > 0 && !isThere;
    isThere = height > 0;
    if (appeared && focused?.closest('main')) focused.scrollIntoView({ block: 'nearest' });
  });
  observer.observe(strip);
  return () => {
    observer.disconnect();
    root.style.scrollPaddingBottom = '';
  };
}
