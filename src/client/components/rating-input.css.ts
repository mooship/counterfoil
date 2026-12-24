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
  '@media': { [media.wide]: { gridTemplateColumns: 'repeat(10, 1fr)' } },
});

export const option = style({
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
    '&[data-checked]': {
      backgroundColor: color.accent,
      borderColor: color.accent,
      color: color.onAccent,
      fontWeight: font.weightDisplay,
    },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: {
        '&[data-checked]': {
          forcedColorAdjust: 'none',
          backgroundColor: 'Highlight',
          borderColor: 'Highlight',
          color: 'HighlightText',
        },
      },
    },
  },
});
