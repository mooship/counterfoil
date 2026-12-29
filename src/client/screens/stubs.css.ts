import { style, styleVariants } from '@vanilla-extract/css';
import { sectionHeading } from '../design/headings.ts';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

export const heading = style(sectionHeading);

/** On a phone the search has a line, and the rest the next. Where there is room, one holds all. */
export const tools = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.xs,
});

export const search = style({
  flex: '1 1 100%',
  '@media': { [media.wide]: { flex: `1 1 ${size.column}`, maxWidth: size.sheet } },
});

export const count = style({
  // On a phone wide enough to go to the next line, where the layout stands beside it.
  flex: '1 1 50%',
  minWidth: 'min-content',
  fontSize: text.sm,
  color: color.muted,
  fontVariantNumeric: 'tabular-nums',
  // Beside the search, which can give up room, a short number is not broken in two. From no
  // width, so that the search is as wide whatever the number is, and before there is one.
  '@media': { [media.wide]: { flexBasis: 0, minWidth: 'max-content' } },
});

export const layout = style({ marginInlineStart: 'auto' });

export const quiet = style({
  fontSize: text.sm,
  color: color.muted,
  fontVariantNumeric: 'tabular-nums',
});

/** Something that went wrong, or is slow, with what can be done about it. */
export const notice = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.sm,
});

/** Further from each other than the stubs in them are. */
export const section = style({
  display: 'grid',
  gap: space.sm,
  marginBlockStart: space.xs,
  selectors: { '& + &': { marginBlockStart: space.md } },
});

/** The sort control beside the heading of what it sorts. */
export const sorted = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.sm,
});

export const group = style({
  display: 'grid',
  gap: space.sm,
  selectors: { '& + &': { marginBlockStart: space.xs } },
});

export const groupHeading = style({
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  color: color.muted,
  fontVariantNumeric: 'tabular-nums',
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

// So that the stub fills it, and those side by side end on one line.
export const entry = style({
  display: 'grid',
  minWidth: 0,
  padding: room,
  margin: `calc(-1 * ${room})`,
});

/**
 * What is far off the screen is not drawn, and is taken to be about this tall until it is. Not
 * for what can be on the first screen: it would be laid out at that height first, and then move.
 */
const unseen = { contentVisibility: 'auto' } as const;

export const farDown = styleVariants({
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
