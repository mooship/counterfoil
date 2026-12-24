import { keyframes, style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, size, space, text } = tokens;

const appear = keyframes({ from: { opacity: 0 } });

export const page = style({
  display: 'grid',
  gap: space.lg,
  maxWidth: size.sheet,
  marginInline: 'auto',
  padding: space.lg,
});

export const heading = style({ fontSize: text.xl, fontWeight: font.weightStrong });

/** Unseen at first, so that a quick answer does not make it flash. */
export const waiting = style({
  animationName: appear,
  animationDuration: motion.fast,
  animationDelay: motion.patience,
  animationFillMode: 'backwards',
});

export const form = style({ display: 'grid', gap: space.md });

/** Buttons and links are as wide as their words, and fields as wide as the page. */
export const actions = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

export const failure = style({ color: color.danger, fontWeight: font.weightStrong });

export const link = style({
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: size.target,
  color: color.accent,
});
