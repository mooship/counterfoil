import { globalStyle, keyframes, style, styleVariants } from '@vanilla-extract/css';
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
  maxWidth: size.measure,
  '::before': {
    ...blank,
    height: `calc(3 * ${text.md} * ${font.leadingBody} + 2 * ${space.md} + 2 * ${size.border})`,
  },
} as const;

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
    // As between the parts of a page.
    gap: space.md,
  },
  part,
  /** A ticket of known words, drawn by `BlankStub`. */
  ticket: { ...patient, position: 'relative', maxWidth: size.measure },
  list: {
    ...part,
    '::before': blank,
    '::after': blank,
    '@media': { ...part['@media'], [narrow]: { alignContent: 'start', minHeight: size.screen } },
  },
});

/** The shape of what will be there, with its border where forced colours leave no other. */
export const surface = style({
  backgroundColor: color.surface,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
});

/** The search field itself, with nothing in it and no line round it. */
export const blankField = style({});

// Over what a field has of its own.
globalStyle(`div${blankField}`, { borderColor: 'transparent' });

/** Takes its room and is not seen. */
export const unseen = style({ visibility: 'hidden' });

// The shape's own border stands for these, or what is built inside it would be that much higher.
globalStyle(`${surface} > ${unseen}`, { borderBlockWidth: 0 });

/** As large as its words, which are not in the page as text. */
export const ghost = style({ '::before': { content: 'attr(data-words)' } });

export const quiet = style({ color: color.muted });

export const panel = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  justifyItems: 'start',
  gap: space.md,
  maxWidth: size.measure,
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

export const updated = style({
  position: 'fixed',
  insetBlockStart: `max(${space.xs}, env(safe-area-inset-top))`,
  insetInlineEnd: space.sm,
  ...aboveTickets('updated'),
  zIndex: 1,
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
