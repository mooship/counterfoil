import { globalStyle, style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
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
  // Under one another in the rail, with the button as wide as the tabs.
  '@media': {
    [media.wide]: { flexDirection: 'column', alignItems: 'stretch', paddingBlockEnd: space.xxs },
  },
});

// Or its margin would pass out of the bar of tabs, and show the page between the bar and what is
// above it.
globalStyle(`:has(> .${notice})`, { display: 'flow-root' });

// It makes the bar of tabs taller, behind which what has focus must not hide.
globalStyle(`body:has(.${notice}) main :is(a, button, input, textarea, select, [tabindex])`, {
  scrollMarginBottom: `calc(${size.target} * 4)`,
});
