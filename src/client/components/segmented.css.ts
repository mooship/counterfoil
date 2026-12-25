import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const group = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

export const label = style({ fontWeight: font.weightStrong });

/** One frame around them all, so that they read as one choice. */
export const options = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: space.xxs,
  padding: space.xxs,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: `calc(${radius.control} + ${space.xxs})`,
  backgroundColor: color.surface,
});

export const option = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: size.target,
  minWidth: size.tab,
  paddingInline: space.sm,
  borderRadius: radius.control,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  userSelect: 'none',
  touchAction: 'manipulation',
  selectors: {
    '&[data-checked]': { color: color.onAccent, backgroundColor: color.accent },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: {
        '&[data-checked]': {
          forcedColorAdjust: 'none',
          color: 'HighlightText',
          backgroundColor: 'Highlight',
        },
      },
    },
  },
});
