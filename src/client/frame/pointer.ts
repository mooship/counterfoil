/**
 * Marks the page while it is being pressed rather than typed at, for global.css to leave the
 * focus ring off. It starts marked, as going back may send neither a press nor a key.
 */
const mark = (on: boolean) => document.documentElement.toggleAttribute('data-pointer', on);
mark(true);
addEventListener('pointerdown', () => mark(true), true);
addEventListener(
  'keydown',
  ({ key, target }) => {
    // A modifier alone moves nothing, and is as often pressed for a click.
    if (/^(Alt|Control|Meta|Shift)$/.test(key)) return;
    // Typing, as on a phone's keyboard, is no sign of getting about by keys. Leaving a field is.
    const typed = (target as Element).matches(
      'textarea, input:not([type="checkbox"], [type="radio"])',
    );
    if (!typed || key === 'Tab' || key === 'Escape') mark(false);
  },
  true,
);
// Tabbing in from the address bar, only the release is heard.
addEventListener('keyup', ({ key }) => key === 'Tab' && mark(false), true);

/**
 * For focus that is moved on arrival. Always as one to be ringed, so that the ring is there at
 * the first key: `focusVisible: false` would outlast it.
 */
export const onArrival = { preventScroll: true, focusVisible: true };
