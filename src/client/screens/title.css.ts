import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { sectionHeading } from '../design/headings.ts';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';
import { closeOverlap } from '../frame/frame.css.ts';

const { color, font, size, space, text } = tokens;

export const heading = style(sectionHeading);

export const missingHeading = style(sectionHeading);

export const link = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: size.target,
  minWidth: size.target,
  color: color.accent,
  fontWeight: font.weightStrong,
});

/** Over the ticket of a pane, in the room above the line of the list's heading. */
export const close = style([
  link,
  {
    justifySelf: 'end',
    marginBlockEnd: closeOverlap,
    // Its foot lies on the edge of the ticket, which comes after it.
    position: 'relative',
    zIndex: 1,
    // The pane scrolls, and would cut a ring outside at its top.
    selectors: { '&:focus-visible': { outlineOffset: `calc(-1 * ${size.focus})` } },
  },
]);

export const actions = style({ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)' });

/** The main one is as wide as the ticket above it, and the others share the line under it. */
export const presses = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });

export const action = style({ display: 'grid', flexBasis: '100%' });

export const beside = style({ display: 'grid', flex: '1 1 auto' });

export const problem = style({ color: color.danger, ':empty': { display: 'none' } });

export const news = style({
  paddingTop: space.xs,
  color: color.muted,
  ':empty': { display: 'none' },
});

/** As wide as the actions above it. */
export const offer = style({ display: 'grid', paddingTop: space.xs });

/** Under what it changes. */
export const verdict = style({ display: 'grid', justifyItems: 'start' });

export const keepsake = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: space.md,
  paddingTop: space.xs,
});

/** The proportion of the catalogue's posters, held whatever is in it. */
export const poster = style({
  position: 'relative',
  display: 'grid',
  placeItems: 'center',
  flex: '0 0 auto',
  width: '36%',
  maxWidth: `calc(${size.word} * 2)`,
  aspectRatio: '210 / 295',
  overflow: 'hidden',
  backgroundColor: color.surface,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
});

export const image = style({
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
});

export const noPoster = style({
  padding: space.xs,
  color: color.muted,
  fontSize: text.sm,
  textAlign: 'center',
  overflowWrap: 'anywhere',
});

export const words = style({
  display: 'grid',
  gap: space.sm,
  // Beside the poster while there is room for a line of words, and under it otherwise.
  flex: `1 1 calc(${size.word} * 2.5)`,
  minWidth: 0,
  overflowWrap: 'anywhere',
});

const edge = (colour: string) => ({ borderInlineStartColor: colour });

/** What the owner said, marked with the colour of its ticket. */
export const reaction = recipe({
  base: {
    display: 'grid',
    gap: space.xxs,
    margin: 0,
    paddingInlineStart: space.sm,
    borderInlineStartWidth: space.xxs,
    borderInlineStartStyle: 'solid',
  },
  variants: {
    colour: {
      1: edge(color.category1),
      2: edge(color.category2),
      3: edge(color.category3),
      4: edge(color.category4),
      5: edge(color.category5),
      6: edge(color.category6),
    },
  },
});

export const label = style({ color: color.muted, fontSize: text.sm });

export const quote = style({ margin: 0, fontSize: text.lg, whiteSpace: 'pre-line' });

export const tags = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: space.xs,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const tag = style({
  paddingBlock: space.xxs,
  paddingInline: space.sm,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  fontSize: text.sm,
});

/** Parted as the halves of a ticket are. */
export const section = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.sm,
  paddingTop: space.md,
  borderTopWidth: size.stroke,
  borderTopStyle: 'dashed',
  borderTopColor: color.line,
  overflowWrap: 'anywhere',
});

export const rows = style({ margin: 0, padding: 0, listStyle: 'none' });

export const row = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  columnGap: space.md,
  paddingBlock: space.sm,
  selectors: {
    '& + &': {
      borderTopWidth: size.border,
      borderTopStyle: 'solid',
      borderTopColor: color.divider,
    },
    '&:first-child': { paddingTop: 0 },
    '&:last-child': { paddingBottom: 0 },
  },
});

export const rowWords = style({ display: 'grid', flex: '1 1 0', minWidth: 0 });

/** Narrow enough for a rating and a button beside it, and no narrower. */
export const viewingWords = style([rowWords, { flexBasis: `calc(${size.word} * 2)` }]);

export const strong = style({
  fontWeight: font.weightStrong,
  fontVariantNumeric: 'tabular-nums',
});

export const muted = style({
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: space.sm,
  color: color.muted,
  fontSize: text.sm,
  fontVariantNumeric: 'tabular-nums',
});

/** As what a viewing was said of, on a line of its own. */
export const why = style({ flexBasis: '100%', paddingTop: space.xxs, color: color.muted });

export const said = style({ flexBasis: '100%', paddingTop: space.xxs, whiteSpace: 'pre-line' });

/** Filled, so that it is found at a glance, and boxed where backgrounds go. */
export const fresh = style({
  marginInlineStart: space.xs,
  paddingInline: space.xs,
  backgroundColor: color.ink,
  color: color.bg,
  fontSize: text.xs,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
  '@media': { [media.forcedColors]: { borderColor: color.ink } },
});

export const score = style({
  fontSize: text.xl,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: font.leadingDisplay,
});

export const outOf = style({ color: color.muted, fontSize: text.sm });

export const prose = style({ maxWidth: size.measure });

export const sources = style({
  display: 'grid',
  gap: space.sm,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const links = style({ display: 'flex', flexWrap: 'wrap', columnGap: space.lg });

export const missing = style({ display: 'grid', justifyItems: 'start', gap: space.sm });

/** At the end of the viewing's own line, or on the next where that is too narrow. */
export const correct = style({ marginInlineStart: 'auto' });
