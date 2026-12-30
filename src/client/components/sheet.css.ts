import { createVar, globalStyle, style } from '@vanilla-extract/css';
import { sectionHeading } from '../design/headings.ts';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, motion, shadow, size, space } = tokens;

// Above whatever of the page is stuck to its edges, such as the bar of tabs.
const ABOVE_PAGE = 2;

/**
 * What a sheet leaves free at its sides and its end. A part that goes from side to side, or to the
 * end, reaches out by the same.
 */
export const room = { left: createVar(), right: createVar(), end: createVar() };

/**
 * How much of its own height a sheet is down by. The sheet moves as this number does, and not by a
 * transition of `transform` or `translate`: WebKit takes those off the main thread, and now and
 * then draws the last frame of the move where the first one was. Nor by anything of its layout,
 * which a browser counts as the page shifting under the reader.
 */
const down = createVar({ syntax: '<number>', inherits: false, initialValue: '0' });
const downName = down.slice('var('.length, -1);

export const backdrop = style({
  position: 'fixed',
  zIndex: ABOVE_PAGE,
  inset: 0,
  backgroundColor: color.scrim,
  transitionProperty: 'opacity',
  transitionDuration: motion.slow,
  selectors: {
    '&[data-starting-style], &[data-ending-style]': { opacity: 0 },
    '&[data-ending-style]': { transitionDuration: motion.fast },
  },
});

export const sheet = style({
  position: 'fixed',
  zIndex: ABOVE_PAGE,
  insetInline: 0,
  // Set by the sheet while a keyboard lies over the page.
  bottom: 'var(--covered, 0%)',
  maxHeight: `calc(${size.raisedHeight} - var(--covered, 0%))`,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  scrollPaddingTop: `calc(${size.target} + ${space.xxl})`,
  // A column, so that a form in it can keep its button below fields that scroll.
  display: 'flex',
  flexDirection: 'column',
  gap: space.md,
  vars: {
    [room.left]: `max(${space.lg}, env(safe-area-inset-left))`,
    [room.right]: `max(${space.lg}, env(safe-area-inset-right))`,
    [room.end]: `max(${space.lg}, env(safe-area-inset-bottom))`,
  },
  paddingInline: `${room.left} ${room.right}`,
  paddingBottom: room.end,
  backgroundColor: color.surface,
  // Clear, so that only forced colours, which have no shadow, draw it.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
  containerType: 'inline-size',
  boxShadow: shadow.raised,
  transform: `translateY(calc(${down} * 100%))`,
  transitionProperty: `${downName}, opacity`,
  // It has all of its own height to come up, and leaves at once.
  transitionDuration: motion.slow,
  transitionTimingFunction: motion.ease,
  selectors: {
    '&[data-starting-style], &[data-ending-style]': { vars: { [down]: '1' } },
    '&[data-ending-style]': { transitionDuration: motion.fast },
  },
  '@media': {
    [media.wide]: {
      // Clear of the screen's edges, and of what lies over them.
      vars: { [room.left]: space.lg, [room.right]: space.lg, [room.end]: space.lg },
      inset: 0,
      margin: 'auto',
      width: size.measure,
      height: 'fit-content',
      transitionDuration: motion.fast,
      selectors: {
        '&[data-starting-style], &[data-ending-style]': { vars: { [down]: '0' }, opacity: 0 },
      },
    },
    // Nor is it put below for the frame before it comes up.
    [media.reducedMotion]: {
      transitionProperty: 'none',
      selectors: { '&[data-starting-style], &[data-ending-style]': { vars: { [down]: '0' } } },
    },
  },
});

/** Or the sheet would grow all at once as a long form took the place of the wait for it. */
export const tall = style({
  height: `calc(${size.raisedHeight} - var(--covered, 0%))`,
  '@media': { [media.wide]: { height: 'fit-content' } },
});

export const header = style({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  paddingTop: space.md,
  paddingBottom: space.sm,
  // From side to side, so that what scrolls is cut off at an edge that can be seen.
  marginInline: `calc(-1 * ${room.left}) calc(-1 * ${room.right})`,
  paddingInline: `${room.left} ${room.right}`,
  borderBottom: `${size.border} solid ${color.divider}`,
  backgroundColor: color.surface,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'start',
  justifyContent: 'space-between',
  gap: space.md,
  // With very large text it would take much of the sheet, and cover the field in focus.
  '@container': { [media.cramped]: { position: 'static' } },
});

/** Breaks beside the way out, which goes under it only where there is no room for a word. */
export const title = style({
  ...sectionHeading,
  flex: `1 1 calc(${size.word} * 2)`,
  minWidth: 0,
  overflowWrap: 'anywhere',
  // In the middle of the button while it is one line.
  paddingBlock: space.xs,
});

/** A blank ticket has the colour of the sheet, and would not be seen on it. */
globalStyle(`${sheet} [data-blank] > div`, { backgroundColor: color.bg });
