import { style } from '@vanilla-extract/css';
import { news } from '../../components/show-more.css.ts';
import { sectionHeading } from '../../design/headings.ts';
import { tokens } from '../../design/tokens.css.ts';

export { answer, failure, news, status } from '../../components/show-more.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const heading = style(sectionHeading);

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

const line = `${text.md} * ${font.leadingBody}`;

/** Room for the time zone and its button, so that what is under them stays when they come. */
export const zoneToCome = style({
  minHeight: `calc(${line} + ${space.sm} + ${size.target})`,
});

/** And for the three lines above those. */
export const zonePartToCome = style({
  minHeight: `calc(4 * ${line} + 2 * ${space.sm} + ${size.target})`,
});

/** Room for the date of the last backup. */
export const backupToCome = style({ minHeight: `calc(${line})` });

/** Things as wide as their words. */
export const actions = style({
  display: 'flex',
  flexWrap: 'wrap',
  gap: space.sm,
  // For the name of a time zone, which can be longer than a small phone is wide.
  overflowWrap: 'anywhere',
});

export const quiet = style({ color: color.muted });

export const words = style({ display: 'grid', gap: space.sm, overflowWrap: 'anywhere' });

export const form = style([section, { gap: space.md }]);

const link = style({ color: color.accent });

/** A link that stands alone, and so is as big as a button to press. */
export const standingLink = style([
  link,
  { display: 'inline-flex', alignItems: 'center', minHeight: size.target, justifySelf: 'start' },
]);

export const steps = style({
  display: 'grid',
  gap: space.sm,
  margin: 0,
  // Room for the numbers, which grow with the text.
  paddingInlineStart: `calc(${text.md} * 1.5)`,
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

/** What one write did to each of several titles. */
export const parts = style({ display: 'grid', gap: space.xs, margin: 0 });

export const part = style({
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
});

export const done = style({ margin: 0 });

/** Opens the others, and so is as big as a button. */
export const more = style({
  width: 'fit-content',
  minHeight: size.target,
  paddingBlock: space.xs,
  color: color.accent,
  cursor: 'pointer',
});

export const blocked = style({ display: 'grid', gap: space.xs });

/** Links that stand side by side where there is room. */
export const links = style({
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: space.md,
  // As close to what is around them as their words look, and not as what can be pressed is.
  marginBlock: `calc(-1 * ${space.xs})`,
});

export const current = style({ fontWeight: font.weightStrong, overflowWrap: 'anywhere' });

/** A button, and what it has to say. */
export const beside = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.sm,
});

/** How many of each, as wide as the longest name and number take. */
export const counts = style({ display: 'grid', gap: space.xs });

export const count = style({
  display: 'flex',
  flexWrap: 'wrap',
  justifyContent: 'space-between',
  columnGap: space.md,
  fontVariantNumeric: 'tabular-nums',
});

/** A heading that the page scrolls to, with the line before it still in sight. */
export const arrival = style([heading, { scrollMarginTop: size.target }]);
