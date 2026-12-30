import { globalStyle, style } from '@vanilla-extract/css';
import { ringInside } from '../design/ring-inside.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

export const screen = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.xl,
});

export const part = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignContent: 'start',
  gap: space.sm,
});

export const failed = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

export const blank = style({ maxWidth: size.measure });

export const cards = style({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, calc(${size.column} * 1.5)), 1fr))`,
  gap: space.md,
  margin: 0,
  padding: 0,
  listStyle: 'none',
  selectors: { '&[hidden]': { display: 'none' } },
});

/** A ticket, with its counterfoil under it: why it is suggested, and what to answer. */
export const card = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gridTemplateRows: 'auto 1fr auto',
  overflowWrap: 'anywhere',
  selectors: { '&[hidden]': { display: 'none' } },
});

// The ticket's link is joined to the counterfoil, as is its mark while its title is open.
globalStyle(`${card} a:is(:focus-visible, [aria-current])`, ringInside);

const counterfoil = {
  paddingInline: space.md,
  backgroundColor: color.surface,
  // Its border shows the shape where forced colours leave no other.
  borderInlineWidth: size.border,
  borderInlineStyle: 'solid',
  borderInlineColor: 'transparent',
} as const;

export const why = style({
  ...counterfoil,
  display: 'grid',
  alignContent: 'start',
  gap: space.xxs,
  paddingBlock: space.sm,
  borderTopWidth: size.stroke,
  borderTopStyle: 'dashed',
  borderTopColor: color.line,
});

export const label = style({ color: color.muted, fontSize: text.sm });

export const foot = style({
  ...counterfoil,
  display: 'grid',
  gap: space.xs,
  paddingBottom: space.md,
  borderBottomWidth: size.border,
  borderBottomStyle: 'solid',
  borderBottomColor: 'transparent',
});

const sideBySide = {
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc(${size.word} * 1.5)), 1fr))`,
  gap: space.sm,
} as const;

/** One under the other on a narrow card, or “Add to Up next” would take three lines. */
export const actions = style({
  ...sideBySide,
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc(${size.word} * 2.5)), 1fr))`,
});

export const form = style({ display: 'grid', gap: space.md });

/** Skipping is as easy to press as saving. */
export const answers = style(sideBySide);

export const failure = style({ color: color.danger, fontWeight: font.weightStrong });
