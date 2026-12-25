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
  // No room inside the frame, so that it stands as tall as the buttons beside it.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  backgroundColor: color.surface,
});

export const option = style({
  // Fills the frame where large text makes the choices stack.
  flex: '1 0 auto',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: size.target,
  minWidth: size.tab,
  paddingInline: space.sm,
  borderRadius: `calc(${radius.control} - ${size.border})`,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  userSelect: 'none',
  touchAction: 'manipulation',
  selectors: {
    '&[data-checked]': { color: color.onAccent, backgroundColor: color.accent },
    // Inside the frame, or the ring would cover the choice beside it.
    '&:focus-visible': { outlineOffset: `calc(-2 * ${size.focus})` },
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
