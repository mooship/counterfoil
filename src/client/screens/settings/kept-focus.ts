import { type FocusEvent, type RefObject, useEffect, useRef } from 'react';
import { pageHeading } from '../../frame/focus-heading.ts';

/**
 * For a part of a page whose buttons come and go. A button that goes leaves the focus nowhere,
 * and it is then put on the button in `first`, or on the heading of the page if that has gone
 * too. A part with a heading
 * of its own, in `heading`, has it put there instead. What is said beside a button pushes it down, under the bar of tabs, so with each new
 * `news` it is brought back into view. Whoever has gone on elsewhere is left there.
 */
export function useKeptFocus(
  first: RefObject<HTMLElement | null>,
  news: string | undefined,
  heading?: RefObject<HTMLElement | null>,
) {
  const part = useRef<HTMLDivElement>(null);
  const isInside = useRef(false);

  // After each render, as any can take the button away.
  useEffect(() => {
    if (!isInside.current || document.activeElement !== document.body) return;
    isInside.current = false;
    (first.current?.querySelector('button') ?? heading?.current ?? pageHeading())?.focus();
  });

  useEffect(() => {
    const focused = document.activeElement;
    if (news && focused?.matches('button') && part.current?.contains(focused)) {
      focused.scrollIntoView({ block: 'nearest' });
    }
  }, [news]);

  return {
    ref: part,
    onFocus: () => {
      isInside.current = true;
    },
    // React tells of no blur when it takes the element away. If it is only the window that is
    // left, as for a passkey, the element still has the focus.
    onBlur: ({ target }: FocusEvent) => {
      isInside.current = document.activeElement === target;
    },
  };
}
