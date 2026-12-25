import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space } = tokens;

export const group = style({ display: 'grid', gap: space.xs });

export const label = style({ fontWeight: font.weightStrong });

export const options = style({
  display: 'grid',
  gridTemplateColumns: 'repeat(5, 1fr)',
  gap: space.xs,
  // Ten in a line only where each is still big enough to press.
  '@container': { [media.ten]: { gridTemplateColumns: 'repeat(10, 1fr)' } },
});

export const option = style({
  position: 'relative',
  display: 'grid',
  placeItems: 'center',
  minHeight: size.target,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  backgroundColor: color.surface,
  fontVariantNumeric: 'tabular-nums',
  cursor: 'pointer',
  selectors: {
    '&:has(:focus-visible)': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: size.focus,
    },
    '&:has(:checked)': {
      backgroundColor: color.accent,
      borderColor: color.accent,
      color: color.onAccent,
      fontWeight: font.weightDisplay,
    },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: {
        '&:has(:checked)': {
          forcedColorAdjust: 'none',
          backgroundColor: 'Highlight',
          borderColor: 'Highlight',
          color: 'HighlightText',
        },
      },
    },
  },
});

export const input = style({
  appearance: 'none',
  position: 'absolute',
  inset: 0,
  margin: 0,
  opacity: 0,
  cursor: 'pointer',
});
