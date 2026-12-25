/** Whether a key or a pointer was used last. Going back may send neither, so the last stands. */
let byKeyboard = false;
const heed = (event: Event) => {
  byKeyboard = event.type === 'keydown';
};
addEventListener('keydown', heed, true);
addEventListener('pointerdown', heed, true);

/**
 * Focus that is moved on arrival is ringed only for someone on the keyboard. A browser left to
 * itself may ring it after a tap too, as Safari gives a tapped link no focus of its own.
 */
export function focusOnArrival(target: HTMLElement) {
  // Always as one to be ringed, as `focusVisible: false` outlasts the key presses that follow it,
  // and browsers before it choose for themselves. The mark holds the ring off until then.
  target.focus({ preventScroll: true, focusVisible: true });
  if (byKeyboard) return;
  const over = new AbortController();
  const wake = () => {
    delete target.dataset['quiet'];
    over.abort();
  };
  target.dataset['quiet'] = '';
  addEventListener('keydown', wake, { capture: true, signal: over.signal });
  target.addEventListener(
    'blur',
    // Not when it is only the window that is left, which keeps its focus.
    () => document.activeElement !== target && wake(),
    { signal: over.signal },
  );
}
