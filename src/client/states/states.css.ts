import { keyframes, style, styleVariants } from '@vanilla-extract/css';
import { aboveTickets } from '../design/above-tickets.ts';
import { sectionHeading } from '../design/headings.ts';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, radius, size, space, text } = tokens;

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

/** As high as a blank ticket with three lines on it, which is what most parts have at the least. */
const part = {
  ...drawing,
  gridTemplateColumns: 'minmax(0, 1fr)',
  maxWidth: size.sheet,
  '::before': {
    ...blank,
    height: `calc(3 * ${text.md} * ${font.leadingBody} + 2 * ${space.md} + 2 * ${size.border})`,
  },
} as const;

/** From the end of the search in the library to the first stub: a gap, the heading and its gap. */
const toFirstStub = `${space.md} + ${space.xs} + min(${text.xl}, ${size.headline}) * ${font.leadingDisplay} + ${space.sm}`;

/**
 * A part of a page has one. A list of unknown length keeps what is under it off the screen, or
 * that would jump down when the list arrives. The library's are elements of its own
 * (library-blanks.tsx), placed where its search and stubs will be.
 */
export const drawn = styleVariants({
  page: { ...drawing, '::before': blank, '::after': blank },
  library: {
    ...patient,
    position: 'relative',
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr)',
  },
  part,
  list: {
    ...part,
    '::before': blank,
    '::after': blank,
    '@media': { ...part['@media'], [narrow]: { alignContent: 'start', minHeight: size.screen } },
  },
});

const surface = {
  backgroundColor: color.surface,
  border: `${size.border} solid transparent`,
} as const;

export const blankField = style({ ...surface, height: size.target, borderRadius: radius.control });

/** As high as a stub with a short name and no rating: its padding, border, two lines and gaps. */
export const blankStub = style({
  ...surface,
  height: `calc(2 * ${space.md} + 2 * ${size.border} + min(${text.xxl}, ${size.headline}) * ${font.leadingDisplay} + ${text.xs} * ${font.leadingBody} + 2 * ${space.xs})`,
});

export const firstStubs = style({ marginTop: `calc(${toFirstStub})` });

/** Takes its room and is not seen. */
export const unseen = style({ visibility: 'hidden' });

/** As wide as its words, which are not in the page as text. */
export const ghost = style({ '::before': { content: 'attr(data-words)' } });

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
  // A name of its own for each, as a list and the title beside it can both have one.
  ...aboveTickets('match-element'),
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
