import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const chips = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: space.xs,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

const pressable = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: space.xs,
  minHeight: size.target,
  minWidth: size.target,
  paddingInline: space.sm,
  borderRadius: radius.control,
  borderWidth: size.border,
  borderStyle: 'solid',
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  overflowWrap: 'anywhere',
  textAlign: 'start',
  cursor: 'pointer',
  touchAction: 'manipulation',
} as const;

export const chip = style({
  ...pressable,
  borderColor: color.accent,
  backgroundColor: color.surface,
});

/** Drawn rather than written, so that it is no part of the chip's name and needs no translating. */
export const cross = style({
  fontSize: text.lg,
  fontWeight: font.weightBody,
  selectors: { '&::after': { content: "'\\00d7'" } },
});

export const clear = style({
  ...pressable,
  borderColor: 'transparent',
  backgroundColor: 'transparent',
  color: color.accent,
  textDecoration: 'underline',
});
