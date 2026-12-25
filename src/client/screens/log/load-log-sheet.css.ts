import { style } from '@vanilla-extract/css';
import { tokens } from '../../design/tokens.css.ts';

export const notice = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: tokens.space.sm,
});
