import { keyframes, style } from '@vanilla-extract/css';
import { sectionHeading } from '../design/headings.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, motion, radius, size, space, text } = tokens;

export const heading = style(sectionHeading);

const appear = keyframes({ from: { opacity: 0 } });

/** Unseen at first, so that a quick answer does not make it flash. */
export const waiting = style({
  color: color.muted,
  animationName: appear,
  animationDuration: motion.fast,
  animationDelay: motion.patience,
  animationFillMode: 'backwards',
});

export const quiet = style({ color: color.muted });

export const panel = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  justifyItems: 'start',
  gap: space.md,
  maxWidth: size.sheet,
});

export const words = style({ display: 'grid', gap: space.xs });

const stuck = {
  position: 'sticky',
  top: `max(${space.xs}, env(safe-area-inset-top))`,
  zIndex: 1,
} as const;

/** Kept in the page when there is nothing to say, so that what comes into it is announced. */
export const offline = style({
  ...stuck,
  selectors: { '&:empty': { position: 'absolute' } },
});

const boxed = {
  padding: space.sm,
  borderRadius: radius.control,
  backgroundColor: color.surface,
  fontSize: text.sm,
} as const;

export const notice = style({
  display: 'block',
  ...boxed,
  // Told apart from whatever scrolls under it.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
});

/** Takes no room until there is something to say. */
export const unsaid = style({ position: 'absolute' });

export const stale = style({
  ...stuck,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.sm,
  ...boxed,
});
