import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';
import { control as field } from './text-field.css.ts';

const { color, size, space } = tokens;

export const control = style([
  field,
  {
    appearance: 'none',
    paddingInlineEnd: space.xl,
    textOverflow: 'ellipsis',
    '@media': { [media.forcedColors]: { appearance: 'auto' } },
  },
]);

/** The arrow, drawn from two sides of a square, as each browser's own is another. */
export const box = style({
  position: 'relative',
  selectors: {
    '&::after': {
      content: '',
      position: 'absolute',
      insetInlineEnd: space.md,
      top: '50%',
      width: space.xs,
      height: space.xs,
      borderStyle: 'solid',
      borderColor: color.muted,
      borderWidth: `0 ${size.border} ${size.border} 0`,
      transform: 'translateY(-75%) rotate(45deg)',
      pointerEvents: 'none',
    },
  },
  '@media': { [media.forcedColors]: { selectors: { '&::after': { display: 'none' } } } },
});
