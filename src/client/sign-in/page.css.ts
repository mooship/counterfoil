import { keyframes, style } from '@vanilla-extract/css';
import { masthead, pageHeading } from '../design/headings.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, size, space } = tokens;

export const heading = style(pageHeading);

export const wordmark = style(masthead);

const appear = keyframes({ from: { opacity: 0 } });

export const page = style({
  display: 'grid',
  alignContent: 'start',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.lg,
  maxWidth: size.measure,
  marginInline: 'auto',
  padding: space.lg,
  paddingTop: `max(${space.xxxl}, env(safe-area-inset-top))`,
  paddingBottom: `max(${space.lg}, env(safe-area-inset-bottom))`,
  overflowWrap: 'anywhere',
});

/** A ticket in the middle of the screen. */
export const door = style({
  display: 'grid',
  alignContent: 'center',
  gridTemplateColumns: 'minmax(0, 1fr)',
  width: '100%',
  maxWidth: size.measureNarrow,
  minHeight: size.screen,
  marginInline: 'auto',
  padding: space.md,
  paddingTop: `max(${space.md}, env(safe-area-inset-top))`,
  paddingBottom: `max(${space.md}, env(safe-area-inset-bottom))`,
  overflowWrap: 'anywhere',
});

/** Unseen at first, so that a quick answer does not make it flash. */
export const waiting = style({
  animationName: appear,
  animationDuration: motion.fast,
  animationDelay: motion.patience,
  animationFillMode: 'backwards',
});

/** Fields are as wide as the ticket. */
export const form = style({
  display: 'grid',
  justifySelf: 'stretch',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
});

/** Buttons and links are as wide as their words. */
export const actions = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

/** Takes no room until there is something to say. */
export const failure = style({
  color: color.danger,
  fontWeight: font.weightStrong,
  selectors: { '&:empty': { position: 'absolute' } },
});

export const link = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: size.target,
  color: color.accent,
});
