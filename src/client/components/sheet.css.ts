import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, shadow, size, space, text } = tokens;

export const backdrop = style({
  position: 'fixed',
  inset: 0,
  backgroundColor: color.scrim,
  transitionProperty: 'opacity',
  transitionDuration: motion.fast,
  selectors: { '&[data-starting-style], &[data-ending-style]': { opacity: 0 } },
});

export const sheet = style({
  position: 'fixed',
  insetInline: 0,
  bottom: 0,
  maxHeight: size.sheetHeight,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  display: 'grid',
  gap: space.lg,
  padding: space.lg,
  paddingBottom: `max(${space.lg}, env(safe-area-inset-bottom))`,
  backgroundColor: color.surface,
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
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.md,
});

export const title = style({
  fontSize: text.xl,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
});
