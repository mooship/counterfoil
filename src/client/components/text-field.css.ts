import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const field = style({ display: 'grid', gap: space.xxs });

export const label = style({ fontWeight: font.weightStrong });

export const control = style({
  width: '100%',
  minHeight: size.target,
  paddingBlock: space.xs,
  paddingInline: space.sm,
  // Never smaller than the base size, or iOS zooms the page.
  fontSize: text.md,
  color: color.ink,
  backgroundColor: color.surface,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  selectors: { '&[data-invalid]': { borderColor: color.danger } },
});

export const description = style({ fontSize: text.sm, color: color.muted });

export const error = style({
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  color: color.danger,
});
