import { globalStyle, style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { font, size, space, text } = tokens;

export const notice = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.xs,
  // In line with the page above, less the room that the bar leaves beside its tabs.
  paddingBlockStart: space.xs,
  paddingInline: `calc(${size.focus} + ${space.xxs})`,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  // Under one another in the rail, with the button as wide as the tabs.
  '@media': {
    [media.wide]: { flexDirection: 'column', alignItems: 'stretch', paddingBlockStart: 0 },
  },
});

// In line with the names of the tabs under it.
globalStyle(`${notice} > p`, {
  '@media': { [media.wide]: { paddingInline: space.sm } },
});

// It makes the bar of tabs taller, behind which what has focus must not hide.
globalStyle(`body:has(.${notice}) main :is(a, button, input, textarea, select, [tabindex])`, {
  scrollMarginBottom: `calc(${size.target} * 4)`,
});
