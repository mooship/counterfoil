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
  position: 'relative',
  isolation: 'isolate',
  // Fills the frame where large text makes the choices stack.
  flex: '1 0 auto',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  minHeight: size.target,
  minWidth: size.word,
  paddingInline: space.sm,
  borderRadius: `calc(${radius.control} - ${size.border})`,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  overflowWrap: 'anywhere',
  cursor: 'pointer',
  selectors: {
    '&:has(:checked)': { color: color.onAccent, backgroundColor: color.accent },
    // Over the frame's line too, whose corners it then has.
    '&:has(:checked)::before': {
      content: '',
      position: 'absolute',
      zIndex: -1,
      inset: `calc(-1 * ${size.border})`,
      borderRadius: radius.control,
      backgroundColor: 'inherit',
    },
    // Inside the frame, or the ring would cover the choice beside it.
    '&:has(:focus-visible)': {
      outline: `${size.focus} solid ${color.accent}`,
      outlineOffset: `calc(-2 * ${size.focus})`,
    },
    // The arrow keys choose as they move, so the ring is nearly always on the accent.
    '&:has(:checked:focus-visible)': { outlineColor: color.onAccent },
  },
  '@media': {
    [media.forcedColors]: {
      selectors: {
        '&:has(:checked)': {
          forcedColorAdjust: 'none',
          color: 'HighlightText',
          backgroundColor: 'Highlight',
        },
        '&:has(:checked:focus-visible)': { outlineColor: 'HighlightText' },
      },
    },
  },
});

export const narrow = style([option, { minWidth: size.target }]);

/** Over its words, unseen, so that pressing them presses it. */
export const input = style({
  appearance: 'none',
  position: 'absolute',
  inset: 0,
  margin: 0,
  opacity: 0,
  cursor: 'pointer',
});
