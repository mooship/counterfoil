import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space } = tokens;

export const list = style({ display: 'grid', margin: 0, padding: 0, listStyle: 'none' });

export const row = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.xs,
  paddingBlock: space.sm,
  borderBottom: `${size.border} solid ${color.divider}`,
  overflowWrap: 'anywhere',
});

export const name = style({ margin: 0, fontWeight: font.weightStrong });

/** Under one another where the words would otherwise have to break. */
export const moves = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });
