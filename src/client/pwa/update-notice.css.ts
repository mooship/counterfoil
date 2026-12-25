import { globalStyle, style } from '@vanilla-extract/css';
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

// It makes the bar of tabs taller, behind which what has focus must not hide.
globalStyle(`body:has(.${notice}) main :is(a, button, input, textarea, select, [tabindex])`, {
  scrollMarginBottom: `calc(${size.target} * 4)`,
});

export const warning = style({ display: 'grid', justifyItems: 'start', gap: space.md });
