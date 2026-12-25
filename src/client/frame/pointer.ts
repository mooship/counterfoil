/**
 * Marks the page while it is being pressed rather than typed at, for global.css to leave the
 * focus ring off. It starts marked, as going back may send neither a press nor a key.
 */
const mark = (on: boolean) => document.documentElement.toggleAttribute('data-pointer', on);
mark(true);
addEventListener('pointerdown', () => mark(true), true);
addEventListener(
  'keydown',
  ({ key }) => {
    // A modifier alone moves nothing, and is as often pressed for a click.
    if (!/^(Alt|Control|Meta|Shift)$/.test(key)) mark(false);
  },
  true,
);

/**
 * For focus that is moved on arrival. Always as one to be ringed, so that the ring is there at
 * the first key: `focusVisible: false` would outlast it.
 */
export const onArrival = { preventScroll: true, focusVisible: true };
