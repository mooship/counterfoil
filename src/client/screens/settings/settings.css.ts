import { style } from '@vanilla-extract/css';
import { tokens } from '../../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

/** Parts of a page, well apart, and no wider than reads well. */
export const screen = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.xl,
  maxWidth: size.sheet,
});

export const section = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.sm,
});

/** Things as wide as their words. */
export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: space.sm,
  // For the name of a time zone, which can be longer than a small phone is wide.
  overflowWrap: 'anywhere',
});

export const heading = style({ fontSize: text.md, fontWeight: font.weightStrong });

export const quiet = style({ color: color.muted });

export const words = style({ display: 'grid', gap: space.sm, overflowWrap: 'anywhere' });

/** Takes no room until there is something to say. */
export const status = style({ selectors: { '&:empty': { position: 'absolute' } } });

export const news = style([status, { fontWeight: font.weightStrong }]);

export const failure = style([news, { color: color.danger }]);

export const answer = style({ display: 'grid', justifyItems: 'start', gap: space.sm });

export const form = style([section, { gap: space.md }]);

export const link = style({ color: color.accent });

/** A link that stands alone, and so is as big as a button to press. */
export const standingLink = style([
  link,
  { display: 'inline-flex', alignItems: 'center', minHeight: size.target, justifySelf: 'start' },
]);

export const steps = style({
  display: 'grid',
  gap: space.md,
  margin: 0,
  paddingInlineStart: space.lg,
});

export const address = style({
  display: 'block',
  marginBlock: space.xs,
  padding: space.sm,
  borderRadius: radius.control,
  backgroundColor: color.surface,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
  overflowWrap: 'anywhere',
  fontFamily: 'inherit',
  fontWeight: font.weightStrong,
  userSelect: 'all',
});

/** Drawn as what it was, now that it is no more. */
export const undone = style([news, { color: color.muted }]);

export const blocked = style({ display: 'grid', gap: space.xs });

/** Links that stand side by side where there is room. */
export const links = style({ display: 'flex', flexWrap: 'wrap', columnGap: space.md });

export const current = style({ fontWeight: font.weightStrong, overflowWrap: 'anywhere' });

/** A button, and what it has to say. */
export const beside = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.sm,
});
