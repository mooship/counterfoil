import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const versions = style({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, calc(${size.tab} * 1.5)), 1fr))`,
  gap: space.xs,
  width: '100%',
  margin: `${space.xs} 0`,
});

export const version = style({
  display: 'grid',
  alignContent: 'start',
  gap: space.xxs,
  padding: space.sm,
  borderRadius: radius.control,
  border: `${size.border} solid ${color.line}`,
  color: color.ink,
});

export const name = style({ fontSize: text.sm, color: color.muted, fontWeight: font.weightStrong });

export const line = style({ margin: 0, overflowWrap: 'anywhere' });
