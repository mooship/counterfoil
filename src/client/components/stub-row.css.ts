import { style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

/** Holes bitten from the edge, as along the perforation of a whole stub. */
const holes = `radial-gradient(circle at right, transparent ${space.xxs}, currentColor calc(${space.xxs} * 1.12))`;

export const row = style({
  // For the link that lies over it.
  position: 'relative',
  isolation: 'isolate',
  containerType: 'inline-size',
  display: 'grid',
  gridTemplateColumns: `${space.md} minmax(0, 1fr)`,
  height: '100%',
});

export const edge = style({
  maskImage: holes,
  maskSize: `100% ${space.md}`,
  maskRepeat: 'no-repeat round',
  color: color.onCategory,
});

export const face = style({
  display: 'flex',
  // In large text the rating goes under the words, and leaves them the whole line.
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.sm,
  minWidth: 0,
  paddingBlock: space.xs,
  paddingInline: space.sm,
  backgroundColor: color.surface,
  overflowWrap: 'anywhere',
  // Its border shows the shape where forced colours leave no other.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
});

/** In a narrow row the name has a line, and the rest the next. Where there is room, each has a column. */
export const words = style({
  flex: `1 1 calc(${size.word} * 2)`,
  minWidth: 0,
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'baseline',
  columnGap: space.md,
});

export const columns = style({
  '@container': {
    [media.columns]: {
      display: 'grid',
      alignItems: 'center',
      gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr) minmax(0, 1fr)',
    },
  },
});

export const name = style({
  width: '100%',
  minWidth: 0,
  fontSize: `min(${text.lg}, ${size.headline})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
  paddingBlock: space.xxs,
});

export const details = style({ fontSize: text.sm, color: color.muted });

export const status = style({ fontSize: text.sm, fontWeight: font.weightStrong });

/** Kept in place when there is none, so that ratings stand in one column. */
export const rating = style({
  flexShrink: 0,
  // Room for "10/10", so that one long rating does not push its row's columns out of line.
  minWidth: `calc(${text.xl} * 2.25)`,
  marginInlineStart: 'auto',
  textAlign: 'end',
  fontSize: text.xl,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  fontVariantNumeric: 'tabular-nums',
  lineHeight: font.leadingDisplay,
});

export const outOf = style({ fontSize: text.sm, color: color.muted });
