import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, shadow, size, space, text } = tokens;

// Above whatever of the page is stuck to its edges, such as the bar of tabs.
const ABOVE_PAGE = 2;

export const backdrop = style({
  position: 'fixed',
  zIndex: ABOVE_PAGE,
  inset: 0,
  backgroundColor: color.scrim,
  transitionProperty: 'opacity',
  transitionDuration: motion.fast,
  selectors: { '&[data-starting-style], &[data-ending-style]': { opacity: 0 } },
});

export const sheet = style({
  position: 'fixed',
  zIndex: ABOVE_PAGE,
  insetInline: 0,
  // Set by the sheet while a keyboard lies over the page.
  bottom: 'var(--covered, 0%)',
  maxHeight: `calc(${size.sheetHeight} - var(--covered, 0%))`,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  scrollPaddingTop: `calc(${size.target} + ${space.xxl})`,
  // A column, so that a form in it can keep its button below fields that scroll.
  display: 'flex',
  flexDirection: 'column',
  gap: space.md,
  paddingInline: `max(${space.lg}, env(safe-area-inset-left)) max(${space.lg}, env(safe-area-inset-right))`,
  paddingBottom: `max(${space.lg}, env(safe-area-inset-bottom))`,
  backgroundColor: color.surface,
  // Clear, so that only forced colours, which have no shadow, draw it.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
  containerType: 'inline-size',
  boxShadow: shadow.raised,
  transitionProperty: 'transform, opacity',
  transitionDuration: motion.fast,
  transitionTimingFunction: motion.ease,
  selectors: {
    '&[data-starting-style], &[data-ending-style]': { transform: 'translateY(100%)' },
  },
  '@media': {
    [media.wide]: {
      inset: 0,
      margin: 'auto',
      width: size.sheet,
      height: 'fit-content',
      selectors: {
        '&[data-starting-style], &[data-ending-style]': { transform: 'none', opacity: 0 },
      },
    },
    [media.reducedMotion]: { transitionProperty: 'none' },
  },
});

export const header = style({
  position: 'sticky',
  top: 0,
  zIndex: 1,
  paddingTop: space.lg,
  paddingBottom: space.xs,
  backgroundColor: color.surface,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.md,
  // With very large text it would take much of the sheet, and cover the field in focus.
  '@container': { [media.cramped]: { position: 'static' } },
});

export const title = style({
  minWidth: 0,
  overflowWrap: 'anywhere',
  fontSize: `min(${text.xl}, ${size.headline})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
});
