import { useEffect, useEffectEvent, useRef, useState } from 'react';

type SheetState = { open: boolean; onOpenChange: (open: boolean) => void };

/**
 * So that nothing typed is lost without a word. With changes, closing the sheet asks once,
 * in the sheet, and Back does the same: the sheet is put back into the history.
 */
export function useGuard(sheet: SheetState, isDirty: boolean, onDiscard: () => void) {
  const [isAsking, setIsAsking] = useState(false);
  // Saved or discarded, so that there is nothing left to hold on to.
  const [isLeft, setIsLeft] = useState(false);
  const isHeld = isDirty && !isLeft;

  function leave() {
    setIsLeft(true);
    sheet.onOpenChange(false);
  }

  /** Closed without saving, so that whatever was done on the way is to be taken back. */
  function discard() {
    onDiscard();
    leave();
  }

  function onOpenChange(open: boolean) {
    if (open) sheet.onOpenChange(true);
    else if (!isHeld || isAsking) discard();
    else setIsAsking(true);
  }

  // The history no longer has the sheet, which only Back does to one that is held.
  const popped = useEffectEvent(() => {
    // Not held, so closed at once. What an untouched form has sent is still to be seen to.
    if (!isHeld) return isLeft ? undefined : onDiscard();
    if (isAsking) return discard();
    setIsAsking(true);
    sheet.onOpenChange(true);
  });
  const wasOpen = useRef(sheet.open);
  useEffect(() => {
    if (wasOpen.current && !sheet.open) popped();
    wasOpen.current = sheet.open;
  }, [sheet.open]);

  return {
    open: sheet.open || isHeld,
    onOpenChange,
    leave,
    discard,
    isAsking: isAsking && isHeld,
    keep: () => setIsAsking(false),
  };
}
