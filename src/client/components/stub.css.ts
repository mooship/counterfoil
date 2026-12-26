import { globalStyle, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { hover, media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, size, space, text } = tokens;

/**
 * Half of each hole is cut from the ticket and half from its end, so they line up until it is torn.
 * `round` stretches the pitch to fit a whole number of holes into the height, so none is sliced.
 */
function perforatedAlong(edge: 'left' | 'right') {
  const holes = `radial-gradient(circle at ${edge}, transparent ${space.xxs}, currentColor calc(${space.xxs} * 1.12))`;
  return { maskImage: holes, maskSize: `100% ${space.md}`, maskRepeat: 'no-repeat round' };
}

export const stub = style({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${space.xl}`,
  color: color.onCategory,
  height: '100%',
  // The layers of its own two halves stay its own, under whatever scrolls over it.
  isolation: 'isolate',
  position: 'relative',
});

/** A title's own ticket: a wider end, and room to read it. */
export const large = style({
  gridTemplateColumns: `minmax(0, 1fr) ${space.xxl}`,
  minHeight: `calc(${size.target} * 4)`,
});

/** A link over the whole stub, above the end that falls in front of its trace. */
export const cover = style({
  position: 'absolute',
  inset: 0,
  zIndex: 2,
  // Scrolled into sight, it keeps its ring clear of the edge.
  scrollMarginBlock: space.xs,
  selectors: {
    '&[aria-current="page"]': {
      outline: `${size.focus} solid ${color.ink}`,
      outlineOffset: size.focus,
    },
    '&:focus-visible': { outline: `${size.focus} solid ${color.accent}` },
  },
  // The system's colours may not tell the mark of the open title from focus, so its line does.
  '@media': {
    [media.forcedColors]: {
      selectors: { '&[aria-current="page"]:not(:focus-visible)': { outlineStyle: 'dashed' } },
    },
  },
});

// The link is clear, so what it lies over shows that it is pressed or pointed at.
globalStyle(`article:has(> ${cover})`, {
  transitionProperty: 'opacity',
  transitionDuration: motion.fast,
});
globalStyle(`article:has(> ${cover}:active)`, { opacity: 0.6 });
globalStyle(`article:has(> ${cover}:hover) :is(h1, h2, h3)`, {
  '@media': {
    [hover]: { textDecoration: 'underline', textDecorationThickness: size.stroke },
  },
});

const column = { gridRow: 1, gridColumn: 2 } as const;

/** No colour of a title's own, and the text of any other surface. */
export const blank = style({
  display: 'grid',
  gridTemplateColumns: `minmax(0, 1fr) ${space.xl}`,
  color: color.ink,
});

/** Torn across instead, for a ticket that stands alone. */
export const blankUpright = style({ display: 'grid', color: color.ink });

/** A half circle bitten out of two corners, which is where a ticket is made to tear. */
function notched(first: string, second: string, along: 'height' | 'width') {
  const bite = (at: string) =>
    `radial-gradient(circle at ${at}, transparent ${space.sm}, currentColor calc(${space.sm} * 1.04))`;
  return {
    maskImage: `${bite(first)}, ${bite(second)}`,
    maskSize: along === 'height' ? '100% 51%' : '51% 100%',
    maskPosition: along === 'height' ? 'top, bottom' : 'left, right',
    maskRepeat: 'no-repeat',
  };
}

const face = style({
  minWidth: 0,
  overflowWrap: 'anywhere',
  padding: space.md,
  backgroundColor: color.surface,
  // Its border shows the shape where forced colours remove the stock.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
});

export const blankFace = style([
  face,
  {
    ...notched('100% 0', '100% 100%', 'height'),
    borderRightWidth: size.stroke,
    borderRightStyle: 'dashed',
    borderRightColor: color.line,
  },
]);

export const blankEnd = style([face, { ...notched('0 0', '0 100%', 'height'), padding: 0 }]);

export const uprightFace = style([
  face,
  {
    ...notched('0 100%', '100% 100%', 'width'),
    display: 'grid',
    gap: space.md,
    paddingBlock: space.xl,
    borderBottomWidth: size.stroke,
    borderBottomStyle: 'dashed',
    borderBottomColor: color.line,
  },
]);

export const uprightEnd = style([
  face,
  {
    ...notched('0 0', '100% 0', 'width'),
    display: 'grid',
    justifyItems: 'start',
    gap: space.xs,
    paddingBlock: space.lg,
  },
]);

export const stock = recipe({
  base: {
    // Invisible until forced colours remove the stock, and then the only thing that shows its shape.
    borderWidth: size.border,
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundClip: 'border-box',
  },
  variants: {
    colour: {
      1: { backgroundColor: color.category1 },
      2: { backgroundColor: color.category2 },
      3: { backgroundColor: color.category3 },
      4: { backgroundColor: color.category4 },
      5: { backgroundColor: color.category5 },
      6: { backgroundColor: color.category6 },
    },
  },
});

export const ticket = style({
  ...perforatedAlong('right'),
  gridRow: 1,
  gridColumn: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: space.xs,
  minWidth: 0,
  overflowWrap: 'anywhere',
  paddingBlock: space.md,
  paddingInline: `${space.md} ${space.lg}`,
});

/** What is left where the end was: its own colour, pale, so that a column of stubs stays straight. */
export const trace = style({
  ...perforatedAlong('left'),
  ...column,
  display: 'none',
  opacity: 0.28,
  selectors: { '[data-torn] > &': { display: 'block' } },
  // With the system's colours an outline here would make the ticket look whole.
  '@media': { [media.forcedColors]: { selectors: { '[data-torn] > &': { display: 'none' } } } },
});

export const end = style({
  ...perforatedAlong('left'),
  ...column,
  // Falls in front of the trace.
  position: 'relative',
  zIndex: 1,
  transformOrigin: 'bottom left',
  selectors: {
    '[data-torn] > &': {
      // Gone once it has fallen, or it would still widen the page.
      display: 'none',
      opacity: 0,
      transform: `translateY(${space.md}) rotate(5deg)`,
      transitionProperty: 'transform, opacity, display',
      transitionBehavior: 'allow-discrete',
      transitionDuration: motion.slow,
      transitionTimingFunction: motion.ease,
    },
  },
  '@media': {
    [media.reducedMotion]: { selectors: { '[data-torn] > &': { transitionProperty: 'none' } } },
  },
});

export const details = style({ fontSize: text.xs, fontWeight: font.weightStrong });

export const title = recipe({
  base: {
    fontWeight: font.weightDisplay,
    fontStretch: font.stretchDisplay,
    lineHeight: font.leadingDisplay,
  },
  variants: {
    size: { short: {}, medium: {}, long: {} },
    prominent: { true: {}, false: {} },
  },
  compoundVariants: [
    {
      variants: { size: 'short', prominent: false },
      style: { fontSize: `min(${text.xxl}, ${size.headline})` },
    },
    {
      variants: { size: 'medium', prominent: false },
      style: { fontSize: `min(${text.xl}, ${size.headline})` },
    },
    {
      variants: { size: 'long', prominent: false },
      style: { fontSize: `min(${text.lg}, ${size.headline})` },
    },
    {
      variants: { size: 'short', prominent: true },
      style: { fontSize: `min(${text.xxxl}, ${size.headline})` },
    },
    {
      variants: { size: 'medium', prominent: true },
      style: { fontSize: `min(${text.xxl}, ${size.headline})` },
    },
    {
      variants: { size: 'long', prominent: true },
      style: { fontSize: `min(${text.xl}, ${size.headline})` },
    },
  ],
});

export const foot = style({
  display: 'flex',
  // Large text puts the rating on a line of its own, and breaks neither.
  flexWrap: 'wrap',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.sm,
  marginTop: 'auto',
  fontSize: text.sm,
  fontWeight: font.weightStrong,
});

export const outOf = style({ fontSize: text.sm });

export const rating = style({
  fontSize: text.xl,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: font.leadingDisplay,
});

globalStyle(`${large} > div:first-child`, { paddingBlock: space.lg, gap: space.sm });
