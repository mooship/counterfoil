import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space } = tokens;

export const list = style({
  display: 'grid',
  margin: 0,
  padding: 0,
  listStyle: 'none',
  // Where the sheet is to be is worked out as a row moves, and not by the browser as well.
  overflowAnchor: 'none',
});

export const row = style({
  position: 'relative',
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.xs,
  paddingBlock: space.sm,
  borderBottom: `${size.border} solid ${color.divider}`,
  overflowWrap: 'anywhere',
});

/**
 * A bar beside the row, which is seen by its shape, and in forced colours too. It stands in what
 * the sheet leaves free at its side, so that it moves nothing.
 */
export const moved = style({
  '::before': {
    content: '""',
    position: 'absolute',
    insetBlock: space.sm,
    insetInlineStart: `calc(-1 * ${space.sm})`,
    borderInlineStart: `${space.xs} solid ${color.ink}`,
  },
});

export const notice = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

export const name = style({ margin: 0, fontWeight: font.weightStrong });

/** Under one another where the words would otherwise have to break. */
export const moves = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });
