import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

export const page = style({
  display: 'grid',
  justifyItems: 'start',
  gap: space.lg,
  maxWidth: size.sheet,
  marginInline: 'auto',
  padding: space.lg,
});

export const heading = style({ fontSize: text.xl, fontWeight: font.weightStrong });

export const form = style({ display: 'grid', justifyItems: 'start', gap: space.md, width: '100%' });

export const failure = style({ color: color.danger, fontWeight: font.weightStrong });

export const link = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: size.target,
  color: color.accent,
});
