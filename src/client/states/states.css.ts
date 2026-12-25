import { keyframes, style, styleVariants } from '@vanilla-extract/css';
import { sectionHeading } from '../design/headings.ts';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, motion, radius, size, space, text } = tokens;

export const heading = style(sectionHeading);

const appear = keyframes({ from: { opacity: 0 } });

/** Unseen at first, so that a quick answer does not make it flash. */
const patient = {
  animationName: appear,
  animationDuration: motion.fast,
  animationDelay: motion.patience,
  animationFillMode: 'backwards',
  // There at once, when the moment is over.
  '@media': { [media.reducedMotion]: { animationTimingFunction: 'step-start' } },
} as const;

export const waiting = style({ ...patient, color: color.muted });

/** As high as a stub, and drawn as one that nothing is printed on. It keeps still. */
const blank = {
  content: '',
  height: `calc(${size.target} * 3)`,
  backgroundColor: color.surface,
  // Its border shows the shape where forced colours leave no other.
  border: `${size.border} solid transparent`,
} as const;

const drawing = {
  ...patient,
  position: 'relative',
  display: 'grid',
  // As the stubs of the library lie.
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size.column}), 1fr))`,
  gap: space.md,
} as const;

// Where tickets lie side by side, a list is not so long.
const narrow = `not all and ${media.wide}`;

const part = {
  ...drawing,
  gridTemplateColumns: 'minmax(0, 1fr)',
  maxWidth: size.sheet,
  '::before': blank,
} as const;

/**
 * A part of a page has one. A list of unknown length keeps what is under it off the screen, or
 * that would jump down when the list arrives.
 */
export const drawn = styleVariants({
  page: { ...drawing, '::before': blank, '::after': blank },
  part,
  list: {
    ...part,
    '::after': blank,
    '@media': { ...part['@media'], [narrow]: { alignContent: 'start', minHeight: size.screen } },
  },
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
