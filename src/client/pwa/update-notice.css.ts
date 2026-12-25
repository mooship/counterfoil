import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const notice = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.xs,
  margin: space.xs,
  paddingBlock: space.xxs,
  paddingInline: `${space.sm} ${space.xxs}`,
  borderRadius: radius.control,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
});

export const warning = style({ display: 'grid', justifyItems: 'start', gap: space.md });
