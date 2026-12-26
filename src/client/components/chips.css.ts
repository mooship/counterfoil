import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const chips = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.xs,
  // With large text a chip fills its target, and would touch the one below.
  rowGap: space.xxs,
  // As close to what is around it as the chips look, and not as the targets round them are.
  marginBlock: `calc(-1 * ${space.xs})`,
  marginInline: 0,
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
} as const;

/** As big as a finger needs, around something smaller to look at. */
export const chip = style({
  ...pressable,
  justifyContent: 'center',
  padding: 0,
  borderColor: 'transparent',
  backgroundColor: 'transparent',
});

export const pill = style({
  display: 'inline-flex',
  alignItems: 'center',
  gap: space.xs,
  paddingBlock: space.xxs,
  paddingInline: space.sm,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.accent,
  borderRadius: radius.control,
  backgroundColor: color.surface,
});

/** Drawn rather than written, so that it is no part of the chip's name and needs no translating. */
export const cross = style({
  fontSize: text.lg,
  fontWeight: font.weightBody,
  lineHeight: font.leadingDisplay,
  selectors: { '&::after': { content: "'\\00d7'" } },
});

export const clear = style({
  ...pressable,
  // In line with the chips when it wraps.
  paddingInline: 0,
  borderWidth: 0,
  backgroundColor: 'transparent',
  color: color.accent,
  textDecoration: 'underline',
});
