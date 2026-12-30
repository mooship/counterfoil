import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { size, space } = tokens;

export const add = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
  maxWidth: size.measure,
});

export const saved = style({ maxWidth: size.measureNarrow });

export const again = style({ display: 'grid', justifyItems: 'start' });
