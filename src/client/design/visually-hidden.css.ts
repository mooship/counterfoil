import { style } from '@vanilla-extract/css';

/** Read aloud by screen readers, and not drawn. */
export const visuallyHidden = style({
  position: 'absolute',
  clipPath: 'inset(50%)',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  width: '1%',
});
