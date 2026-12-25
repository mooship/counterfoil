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
    '&:has([data-checked])': { borderColor: color.accent },
    '&:has(:focus-visible)': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: size.focus,
    },
  },
});

export const box = style({
  display: 'grid',
  placeItems: 'center',
  flexShrink: 0,
  width: size.mark,
  height: size.mark,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  selectors: {
    '&[data-checked]': { borderColor: color.accent, backgroundColor: color.accent },
    '&:focus-visible': { outline: 'none' },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: { '&[data-checked]': { forcedColorAdjust: 'none', backgroundColor: 'Highlight' } },
    },
  },
});

/** A tick drawn from two edges of a box, turned on its side. */
export const tick = style({
  width: '32%',
  height: '62%',
  borderStyle: 'solid',
  borderColor: color.onAccent,
  borderWidth: 0,
  borderRightWidth: size.focus,
  borderBottomWidth: size.focus,
  transform: 'translateY(-10%) rotate(45deg)',
  '@media': {
    [media.forcedColors]: { borderColor: 'HighlightText' },
  },
});

export const name = style({ minWidth: 0, overflowWrap: 'anywhere' });
