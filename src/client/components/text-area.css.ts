import { globalStyle, style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

export const field = style({ display: 'grid', gap: space.xxs });

export const label = style({ fontWeight: font.weightStrong });

/** The field and the copy of its words lie in the same place, and are set alike. */
const set = {
  gridArea: '1 / 1',
  minWidth: 0,
  paddingBlock: space.xs,
  paddingInline: space.sm,
  // Never smaller than the base size, or iOS zooms the page.
  fontSize: text.md,
  fontFamily: 'inherit',
  lineHeight: font.leadingBody,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  borderWidth: size.border,
  borderStyle: 'solid',
  borderRadius: radius.control,
} as const;

export const grow = style({ display: 'grid' });

globalStyle(`${grow}::after`, {
  ...set,
  // A line that was just begun has its room too.
  content: 'attr(data-copy) " "',
  borderColor: 'transparent',
  visibility: 'hidden',
});

export const control = style({
  ...set,
  width: '100%',
  resize: 'none',
  overflow: 'hidden',
  color: color.ink,
  backgroundColor: color.surface,
  borderColor: color.line,
});
