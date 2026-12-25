import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { size, space } = tokens;

export const add = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
  maxWidth: size.sheet,
});

export const saved = style({ maxWidth: size.ticket });

export const again = style({ display: 'grid', justifyItems: 'start' });
