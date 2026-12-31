import { globalStyle, style } from '@vanilla-extract/css';
import * as choice from '../components/choice.css.ts';
import { room } from '../components/sheet.css.ts';
import { media } from '../design/media.ts';
import { ringInside } from '../design/ring-inside.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

/** Scrolls between the title of the sheet and the buttons. */
export const list = style({
  flex: '1 1 auto',
  // With very large text there is still a row to see and to press.
  minHeight: size.target,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  // Or a browser would scroll with a row that moves, and the chosen one is what is followed.
  overflowAnchor: 'none',
});

export const row = style({
  display: 'flex',
  alignItems: 'center',
  gap: space.sm,
  minHeight: size.target,
  padding: space.xs,
  borderBottom: `${size.border} solid ${color.divider}`,
  cursor: 'pointer',
  // Told by the filled circle, and not by the colour alone.
  selectors: {
    '&:has(:checked)': { backgroundColor: color.bg, fontWeight: font.weightStrong },
    '&:has(:focus-visible)': ringInside,
  },
});

export const circle = style([choice.circle, { flex: 'none' }]);

export const place = style({
  minWidth: size.mark,
  color: color.muted,
  fontSize: text.sm,
  fontVariantNumeric: 'tabular-nums',
  textAlign: 'end',
});

export const name = style({ minWidth: 0, overflowWrap: 'anywhere' });

/** Stays at the end of the sheet, clear of what lies over the screen's edge. */
export const foot = style({
  position: 'sticky',
  // A sticky part is held inside the padding, which this one covers.
  bottom: `calc(-1 * ${room.end})`,
  display: 'grid',
  gap: space.xs,
  marginTop: `calc(-1 * ${space.md})`,
  marginBottom: `calc(-1 * ${room.end})`,
  marginInline: `calc(-1 * ${room.left}) calc(-1 * ${room.right})`,
  paddingTop: space.xs,
  paddingBottom: room.end,
  paddingInline: `${room.left} ${room.right}`,
  borderTop: `${size.border} solid ${color.divider}`,
  backgroundColor: color.surface,
});

export const hint = style({ margin: 0, fontSize: text.sm, color: color.muted });

export const hintDone = style([
  hint,
  {
    visibility: 'hidden',
    // Where the text is very large its room is wanted, and the sheet is as high as it may be.
    '@container': { [media.cramped]: { display: 'none' } },
  },
]);

export const notice = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

/** Side by side, and under one another where the words would otherwise have to break. */
export const moves = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });

// Narrower than other buttons, so that the three share one line on a small phone.
globalStyle(`${moves} > button`, { flex: '1 0 auto', paddingInline: space.xs });
