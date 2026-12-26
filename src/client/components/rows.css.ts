import { style } from '@vanilla-extract/css';
import { ringInside } from '../design/ring-inside.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

/** What is behind shows between the rows, which is line enough. */
export const rows = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: size.border,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

const line = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: `${space.xs} ${space.md}`,
  padding: space.md,
  backgroundColor: color.surface,
  // Unseen until forced colours take the surface away, and then what tells one row from the next.
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: 'transparent',
  selectors: {
    'li:first-child > &, li:first-child&': {
      borderStartStartRadius: radius.control,
      borderStartEndRadius: radius.control,
    },
    'li:last-child > &, li:last-child&': {
      borderEndStartRadius: radius.control,
      borderEndEndRadius: radius.control,
    },
  },
} as const;

export const row = style(line);

/** What there is to press goes under the words where there is no room beside them. */
export const words = style({
  // Wide enough for a long word, or what there is to press goes below.
  flex: `1 1 calc(2 * ${size.tab})`,
  minWidth: 0,
  display: 'grid',
  gap: space.xxs,
  overflowWrap: 'anywhere',
});

export const name = style({ fontSize: text.md, fontWeight: font.weightStrong });

/** For the name of a title, set as it is on its stub. */
export const titleName = style({
  fontSize: `min(${text.lg}, ${size.headline})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
});

/** Looks like the name it is, and is told from one that leads nowhere by its line. */
export const nameLink = style({
  display: 'inline-block',
  paddingBlock: space.xxs,
  color: 'inherit',
  '@media': { '(hover: hover)': { selectors: { '&:hover': { color: color.accent } } } },
});

export const detail = style({ fontSize: text.sm, color: color.muted });

export const link = style([
  row,
  {
    flexWrap: 'nowrap',
    minHeight: size.target,
    color: color.ink,
    textDecoration: 'none',
    touchAction: 'manipulation',
    selectors: { '&:focus-visible': ringInside },
    '@media': { '(hover: hover)': { selectors: { '&:hover': { color: color.accent } } } },
  },
]);

/** An arrow that points onwards, drawn from two sides of a square. */
export const onwards = style({
  flex: 'none',
  width: space.xs,
  height: space.xs,
  borderStyle: 'solid',
  borderColor: color.muted,
  borderWidth: `${size.border} ${size.border} 0 0`,
  outline: 'none',
  transform: 'rotate(45deg)',
});
