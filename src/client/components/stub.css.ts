import { style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';
import { media } from '../design/media.ts';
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
});

/** No colour of a title's own, and the text of any other surface. */
export const blank = style([stub, { color: color.ink, height: 'auto' }]);

/** Its border shows the shape where forced colours remove the stock. */
export const plainStock = style({
  backgroundColor: color.surface,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
});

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
  display: 'flex',
  flexDirection: 'column',
  gap: space.xs,
  minWidth: 0,
  overflowWrap: 'anywhere',
  paddingBlock: space.md,
  paddingInline: `${space.md} ${space.lg}`,
});

export const end = style({
  ...perforatedAlong('left'),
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
    textWrap: 'balance',
  },
  variants: {
    size: { short: {}, medium: {}, long: {} },
    prominent: { true: {}, false: {} },
  },
  compoundVariants: [
    { variants: { size: 'short', prominent: false }, style: { fontSize: text.xxl } },
    { variants: { size: 'medium', prominent: false }, style: { fontSize: text.xl } },
    { variants: { size: 'long', prominent: false }, style: { fontSize: text.lg } },
    { variants: { size: 'short', prominent: true }, style: { fontSize: text.xxxl } },
    { variants: { size: 'medium', prominent: true }, style: { fontSize: text.xxl } },
    { variants: { size: 'long', prominent: true }, style: { fontSize: text.xl } },
  ],
});

export const foot = style({
  display: 'flex',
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
