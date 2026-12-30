/**
 * The strip that says what was done lies over the foot of the page. While it is there the window
 * keeps what has focus above it, however tall it is, which grows with the size of the text.
 */
export function keepClearOfStrip(strip: Element | null | undefined) {
  if (!strip) return;
  const root = document.documentElement;
  /** Where the strip began when it was last looked at: the foot of the window, with none. */
  let edge = window.innerHeight;
  const observer = new ResizeObserver(() => {
    const { height, top } = strip.getBoundingClientRect();
    root.style.scrollPaddingBottom = height > 0 ? `${window.innerHeight - top}px` : '';
    const before = edge;
    edge = height > 0 ? top : window.innerHeight;
    // Only what it has just come over is scrolled to, as it appears or grows. What the person
    // has scrolled away from is left alone, and the browser sees to new focus.
    const focused = document.activeElement;
    if (!focused?.closest('main')) return;
    const box = focused.getBoundingClientRect();
    const isCovered = edge < before && box.top < before && box.bottom > edge;
    if (isCovered) focused.scrollIntoView({ block: 'nearest' });
  });
  observer.observe(strip);
  return () => {
    observer.disconnect();
    root.style.scrollPaddingBottom = '';
  };
}

/**
 * Notes how tall the bar of tabs of a phone is, for frame.css to keep what has focus above it.
 * Large text, the safe area and the offer of an update all make it taller. Beside the page, on a
 * wide screen, the foot it stands in has no box of its own, and nothing lies over the page.
 */
export function measureBar(bar: HTMLElement | null) {
  if (!bar) return;
  const { style } = document.documentElement;
  const observer = new ResizeObserver(([size]) => {
    // WebKit first reports a bar that is not laid out yet, as nothing by nothing. Reading its
    // height then would lay it out while sizes are still being reported, which WebKit writes up as
    // an error. Its true size is reported next.
    if (!size?.contentRect.height) return;
    style.setProperty('--bar', `${bar.parentElement?.offsetHeight ? bar.offsetHeight : 0}px`);
  });
  observer.observe(bar);
  return () => {
    observer.disconnect();
    style.removeProperty('--bar');
  };
}
