import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space } = tokens;

export const group = style({ display: 'grid', gap: space.xs });

export const label = style({ fontWeight: font.weightStrong });

export const options = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });

export const option = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: space.xs,
  minHeight: size.target,
  minWidth: size.target,
  paddingInline: space.sm,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  backgroundColor: color.surface,
  cursor: 'pointer',
  touchAction: 'manipulation',
  selectors: {
    '&:has(:checked)': { borderColor: color.accent },
    '&:has(:focus-visible)': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: size.focus,
    },
  },
});

export const box = style({
  appearance: 'none',
  display: 'grid',
  placeItems: 'center',
  flexShrink: 0,
  margin: 0,
  width: size.mark,
  height: size.mark,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  cursor: 'pointer',
  selectors: {
    '&:checked': { borderColor: color.accent, backgroundColor: color.accent },
    // A tick drawn from two edges of a box, turned on its side.
    '&:checked::after': {
      content: "''",
      width: '32%',
      height: '62%',
      borderStyle: 'solid',
      borderColor: color.onAccent,
      borderWidth: 0,
      borderRightWidth: size.focus,
      borderBottomWidth: size.focus,
      transform: 'translateY(-10%) rotate(45deg)',
    },
    // The whole option shows it.
    '&:focus-visible': { outline: 'none' },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: {
        '&:checked': { forcedColorAdjust: 'none', backgroundColor: 'Highlight' },
        '&:checked::after': { borderColor: 'HighlightText' },
      },
    },
  },
});

export const name = style({ minWidth: 0, overflowWrap: 'anywhere' });
