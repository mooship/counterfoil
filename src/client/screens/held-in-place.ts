import { useLayoutEffect, useRef } from 'react';

const px = (length: string) => Number.parseFloat(length) || 0;

/** How far down its sheet a button is, which a sheet that is still rising does not change. */
const placeIn = (sheet: HTMLElement, button: HTMLElement) =>
  button.getBoundingClientRect().top - sheet.getBoundingClientRect().top;

/**
 * Puts the button at `top` again, by scrolling the sheet. Near either end it cannot scroll far
 * enough, so room is given there, above or below the list.
 */
function putBack(sheet: HTMLElement, list: HTMLElement, button: HTMLElement, top: number) {
  // On a wide screen the sheet is as high as its content, and would move as room is given.
  sheet.style.height ||= `${sheet.offsetHeight}px`;
  let down = placeIn(sheet, button) - top;
  const above = px(list.style.paddingTop);
  if (down > 0) {
    const used = Math.min(above, down);
    list.style.paddingTop = `${above - used}px`;
    down -= used;
    const end = sheet.getBoundingClientRect().top + sheet.clientTop + sheet.clientHeight;
    const after = px(getComputedStyle(sheet).paddingBottom);
    const short = down + end - after - list.getBoundingClientRect().bottom;
    if (short > 0) list.style.paddingBottom = `${px(list.style.paddingBottom) + short}px`;
  } else {
    const scrolled = Math.min(sheet.scrollTop, -down);
    list.style.paddingTop = `${above - down - scrolled}px`;
    down = -scrolled;
  }
  sheet.scrollTop += down;
}

/**
 * Keeps a button that moved its row under the finger, or the pointer, so that the next press is
 * of the same title. Call what comes back with the button as it is pressed.
 */
export function useHeldInPlace(order: string) {
  const held = useRef<{ button: HTMLElement; top: number | null }>(null);

  useLayoutEffect(() => {
    const now = held.current;
    held.current = null;
    const sheet = now?.button.closest<HTMLElement>('[data-sheet]');
    const list = now?.button.closest('ol');
    if (!order || !now || !sheet || !list) return;
    if (now.top !== null) return putBack(sheet, list, now.button, now.top);
    list.style.padding = '';
    sheet.scrollTop = 0;
    now.button.scrollIntoView({ block: 'nearest' });
  }, [order]);

  return (button: HTMLElement, isFollowed: boolean) => {
    const sheet = button.closest<HTMLElement>('[data-sheet]');
    if (sheet) held.current = { button, top: isFollowed ? null : placeIn(sheet, button) };
  };
}
