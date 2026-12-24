import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const group = style({ display: 'grid', gap: space.xs });

export const label = style({ fontWeight: font.weightStrong });

export const options = style({ display: 'grid', gap: space.xs });

export const option = style({
  display: 'grid',
  gridTemplateColumns: 'auto 1fr',
  alignItems: 'start',
  gap: space.sm,
  minHeight: size.target,
  padding: space.sm,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  backgroundColor: color.surface,
  cursor: 'pointer',
  // The dot is small, so the whole option shows that it has focus or is chosen.
  selectors: {
    '&:has([data-checked])': { borderColor: color.accent },
    '&:has(:focus-visible)': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: size.focus,
    },
  },
});

export const circle = style({
  display: 'grid',
  placeItems: 'center',
  width: size.mark,
  height: size.mark,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: '50%',
  selectors: {
    '&[data-checked]': { borderColor: color.accent },
    '&:focus-visible': { outline: 'none' },
  },
});

export const dot = style({
  width: '50%',
  height: '50%',
  borderRadius: '50%',
  backgroundColor: color.accent,
  '@media': {
    [media.forcedColors]: { forcedColorAdjust: 'none', backgroundColor: 'Highlight' },
  },
});

export const words = style({ display: 'grid', minWidth: 0 });

export const name = style({ fontWeight: font.weightStrong });

export const description = style({ fontSize: text.sm, color: color.muted });

export const error = style({
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  color: color.danger,
});
