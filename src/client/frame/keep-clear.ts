/**
 * The strip that says what was done lies over the foot of the page. While it is there the window
 * keeps what has focus above it, however tall it is, which grows with the size of the text.
 */
export function keepClearOfStrip(foot: HTMLElement | null) {
  const strip = foot?.firstElementChild;
  if (!strip) return;
  const root = document.documentElement;
  const observer = new ResizeObserver(() => {
    const { height, top } = strip.getBoundingClientRect();
    root.style.scrollPaddingBottom = height > 0 ? `${window.innerHeight - top}px` : '';
    // It may have come over what already had the focus.
    const focused = document.activeElement;
    if (height > 0 && focused?.closest('main')) focused.scrollIntoView({ block: 'nearest' });
  });
  observer.observe(strip);
  return () => {
    observer.disconnect();
    root.style.scrollPaddingBottom = '';
  };
}
