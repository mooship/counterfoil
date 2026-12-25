import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const count = style({
  fontSize: text.sm,
  color: color.muted,
  fontVariantNumeric: 'tabular-nums',
});

export const stubs = style({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size.column}), 1fr))`,
  gap: space.md,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

export const empty = style({ display: 'grid', gap: space.lg, maxWidth: size.sheet });

export const lead = style({ color: color.muted, fontSize: text.md, fontWeight: font.weightBody });

export const way = style({ display: 'grid', justifyItems: 'start', gap: space.sm });

export const wayHeading = style({
  fontSize: `min(${text.xl}, ${size.headline})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
});

export const address = style({
  maxWidth: '100%',
  padding: space.sm,
  borderRadius: radius.control,
  backgroundColor: color.bg,
  overflowWrap: 'anywhere',
  // Not the browser's typewriter face, which belongs to no part of this.
  fontFamily: 'inherit',
  fontSize: text.sm,
  fontVariantNumeric: 'tabular-nums',
  userSelect: 'all',
});

export const settings = style({ display: 'grid', gap: space.xl, maxWidth: size.sheet });

export const section = style({ display: 'grid', justifyItems: 'start', gap: space.sm });

export const sectionHeading = style({ fontSize: text.md, fontWeight: font.weightStrong });

export const failure = style({ color: color.danger, fontWeight: font.weightStrong });
