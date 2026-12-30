import { style } from '@vanilla-extract/css';
import { sectionHeading } from '../design/headings.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const wayHeading = style(sectionHeading);

export const empty = style({ display: 'grid', gap: space.lg, maxWidth: size.measure });

export const lead = style({ color: color.muted, fontSize: text.md, fontWeight: font.weightBody });

export const way = style({ display: 'grid', justifyItems: 'start', gap: space.sm });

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
