import { globalStyle, style } from '@vanilla-extract/css';
import { box, option } from '../../components/check-group.css.ts';
import { room } from '../../components/sheet.css.ts';
import { media } from '../../design/media.ts';
import { tokens } from '../../design/tokens.css.ts';

const { color, font, size, space, text } = tokens;

const stacked = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
} as const;

/** The fields scroll, above a bar that does not lie over them. */
export const form = style({
  display: 'flex',
  flexDirection: 'column',
  // Up to the line under the title of the sheet.
  marginTop: `calc(-1 * ${space.md})`,
  // All of a sheet that is higher than it, so that the bar is still at its foot.
  flexGrow: 1,
  minHeight: 0,
  '@container': { [media.cramped]: { minHeight: 'auto' } },
  '@media': { [media.short]: { minHeight: 'auto' } },
});

const scrolled = {
  ...stacked,
  alignContent: 'start',
  minHeight: 0,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  // Room for the ring round a field, which what scrolls would cut off.
  paddingInline: `calc(2 * ${size.focus})`,
  marginInline: `calc(-2 * ${size.focus})`,
  paddingBlock: space.md,
  // What is scrolled to stops short of the lines above and below.
  scrollPaddingBlock: space.md,
  '@container': { [media.cramped]: { minHeight: 'auto', overflowY: 'visible' } },
  '@media': { [media.short]: { minHeight: 'auto', overflowY: 'visible' } },
} as const;

export const fields = style(scrolled);

/** The fields of a viewing, apart from what stands for the title above them. */
export const viewing = style(stacked);

/** As high before the answers come as after, so that the field does not move. */
export const searching = style([scrolled, { height: size.results }]);

export const search = style(stacked);
export const group = style({ ...stacked, gap: space.xs });

export const heading = style({
  fontSize: text.sm,
  color: color.muted,
  fontWeight: font.weightStrong,
});

export const rows = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.xs,
  margin: 0,
  padding: 0,
  listStyle: 'none',
});

/** A button that lies over a row, as a link does. */
export const press = style({
  padding: 0,
  width: '100%',
  background: 'transparent',
  border: 0,
  cursor: 'pointer',
});

/** A title that the library does not have, and so has no stock: a ticket not yet printed. */
export const match = style({
  display: 'grid',
  justifyItems: 'start',
  width: '100%',
  minHeight: size.target,
  paddingBlock: space.xs,
  paddingInline: space.sm,
  textAlign: 'start',
  color: color.ink,
  backgroundColor: 'transparent',
  borderWidth: size.border,
  borderStyle: 'dashed',
  borderColor: color.line,
  overflowWrap: 'anywhere',
  cursor: 'pointer',
});

export const matchName = style({
  fontSize: `min(${text.lg}, ${size.headline})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
  paddingBlock: space.xxs,
});

export const details = style({
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: space.sm,
  color: color.muted,
  fontSize: text.sm,
});

export const blankName = style([matchName, { fontSize: `min(${text.xl}, ${size.headline})` }]);

export const quiet = style({
  color: color.muted,
  selectors: { '&:empty': { position: 'absolute' } },
});

export const rating = style({ display: 'grid', gap: space.xs });

export const clear = style({ justifySelf: 'start' });

export const whole = style({ display: 'grid', gap: space.xs });

export const has = style({
  display: 'grid',
  gap: space.xxs,
  margin: 0,
  color: color.muted,
  overflowWrap: 'anywhere',
  whiteSpace: 'pre-line',
});

/** Two by two on a phone, where four in a line would leave one by itself. */
export const date = style({});

globalStyle(`${date} [role="radiogroup"]`, {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  justifySelf: 'stretch',
  // With very large text, two of them would break inside their words.
  '@container': { [media.cramped]: { gridTemplateColumns: 'minmax(0, 1fr)' } },
});

globalStyle(`${date} [role="radiogroup"]`, {
  '@media': { [media.wide]: { display: 'flex', justifySelf: 'start' } },
});

/** Lighter than a button, being the way back and not the way on. */
export const change = style({
  minHeight: size.target,
  marginBlock: `calc(-1 * ${space.xs})`,
  padding: 0,
  textAlign: 'start',
  color: color.accent,
  fontWeight: font.weightStrong,
  textDecoration: 'underline',
  background: 'transparent',
  border: 0,
  cursor: 'pointer',
});

const nothing = { selectors: { '&:empty': { position: 'absolute' } } } as const;

export const news = style([nothing, { fontWeight: font.weightStrong }]);

export const failure = style([nothing, { color: color.danger, fontWeight: font.weightStrong }]);

/** At the bottom of the sheet, under a thumb, however long the form is. */
export const foot = style([
  stacked,
  {
    flexShrink: 0,
    marginTop: 'auto',
    gap: space.xs,
    marginInline: `calc(-1 * ${room.left}) calc(-1 * ${room.right})`,
    paddingTop: space.md,
    paddingInline: `${room.left} ${room.right}`,
    borderTop: `${size.border} solid ${color.divider}`,
  },
]);

export const unfoot = style({ display: 'contents' });

// With no bar under it, what is found goes on to the end of the sheet.
globalStyle(`${searching}:has(+ ${unfoot})`, {
  height: `calc(${size.results} + ${room.end})`,
  marginBottom: `calc(-1 * ${room.end})`,
  paddingBottom: room.end,
});

export const question = style({
  display: 'grid',
  gap: space.sm,
  fontWeight: font.weightStrong,
});

/** The main thing to keep a title as, over the others. */
export const kept = style({ display: 'grid', gap: space.xs });

export const choices = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });

/** Shares the line with any other, and fills it. */
export const side = style({ display: 'grid', flex: '1 1 auto' });

/** One box to tick, as those in a group are. */
export const check = style([option, { justifySelf: 'start' }]);
export const checkBox = style([box]);
