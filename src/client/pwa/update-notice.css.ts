import { globalStyle, style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';
import { tabEdge } from '../frame/tab-edge.ts';

const { font, space, text } = tokens;

export const notice = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.xs,
  // In line with the page above, less the room that the bar leaves beside its tabs.
  paddingBlockStart: space.xs,
  paddingInline: tabEdge,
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
