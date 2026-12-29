import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space } = tokens;

export const group = style({ display: 'grid', gap: space.xs });

export const label = style({ color: color.muted, fontWeight: font.weightStrong });

export const pills = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });

/** Filled once tapped. It keeps its width, so that nothing moves from under the thumb. */
export const pill = style({
  position: 'relative',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: size.target,
  minWidth: size.target,
  paddingInline: space.sm,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  backgroundColor: color.surface,
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  selectors: {
    '&:has(:checked)': {
      borderColor: color.accent,
      backgroundColor: color.accent,
      color: color.onAccent,
    },
    '&:has(:focus-visible)': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: size.focus,
    },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: {
        '&:has(:checked)': {
          forcedColorAdjust: 'none',
          borderColor: 'Highlight',
          backgroundColor: 'Highlight',
          color: 'HighlightText',
        },
      },
    },
  },
});

/** Over the whole pill, and not seen, as the pill shows what it says. */
export const input = style({
  // Over the border too, so that all of the 44 pixels are the check box's own.
  position: 'absolute',
  inset: `calc(-1 * ${size.border})`,
  width: `calc(100% + 2 * ${size.border})`,
  height: `calc(100% + 2 * ${size.border})`,
  margin: 0,
  appearance: 'none',
  background: 'transparent',
  border: 0,
  cursor: 'pointer',
  selectors: { '&:focus-visible': { outline: 'none' } },
});

export const name = style({ minWidth: 0 });
