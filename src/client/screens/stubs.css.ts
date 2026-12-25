import { style, styleVariants } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

export const tools = style({ display: 'grid', gap: space.sm });

export const bar = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.sm,
});

/** A search field is no wider than it reads well. */
export const search = style({ maxWidth: size.sheet });

export const quiet = style({
  fontSize: text.sm,
  color: color.muted,
  fontVariantNumeric: 'tabular-nums',
});

export const partial = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.sm,
});

export const section = style({ display: 'grid', gap: space.sm });

export const heading = style({
  fontSize: `min(${text.xl}, ${size.headline})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
});

const bare = { display: 'grid', margin: 0, padding: 0, listStyle: 'none' } as const;

export const list = styleVariants({
  grid: {
    ...bare,
    gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size.column}), 1fr))`,
    gap: space.md,
  },
  list: { ...bare, gridTemplateColumns: 'minmax(0, 1fr)', gap: space.xs },
});

/** Room round each for a focus ring, which what is not drawn until needed would cut off. */
const room = `calc(${size.focus} * 2)`;

/** What is far off the screen is not drawn, and is taken to be about this tall until it is. */
const unseen = {
  contentVisibility: 'auto',
  minWidth: 0,
  padding: room,
  margin: `calc(-1 * ${room})`,
} as const;

export const entry = styleVariants({
  grid: { ...unseen, containIntrinsicSize: `auto calc(${size.target} * 3.5)` },
  list: { ...unseen, containIntrinsicSize: `auto calc(${size.target} * 1.6)` },
});

export const more = style({ display: 'grid', justifyItems: 'center', gap: space.xs });

export const nothing = style({ display: 'grid', justifyItems: 'start', gap: space.md });

export const card = style({ maxWidth: size.sheet });

export const pair = style({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc(${size.tab} * 2)), 1fr))`,
  gap: space.md,
});

export const sheetActions = style({ display: 'flex', flexWrap: 'wrap', gap: space.sm });
