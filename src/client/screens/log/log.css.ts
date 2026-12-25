import { globalStyle, style } from '@vanilla-extract/css';
import { media } from '../../design/media.ts';
import { tokens } from '../../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

const stacked = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
} as const;

/** The fields scroll, above a bar that does not lie over them. */
export const form = style({
  display: 'flex',
  flexDirection: 'column',
  gap: space.md,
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
  padding: `calc(2 * ${size.focus})`,
  // Not as far at the foot, where the edge stays clear of the bar with Save.
  margin: `calc(-2 * ${size.focus}) calc(-2 * ${size.focus}) calc(-1 * ${space.xxs})`,
  '@container': { [media.cramped]: { minHeight: 'auto', overflowY: 'visible' } },
  '@media': { [media.short]: { minHeight: 'auto', overflowY: 'visible' } },
} as const;

export const fields = style(scrolled);

/** As high before the answers come as after, so that the field does not move. */
export const searching = style([scrolled, { height: size.search }]);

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
  touchAction: 'manipulation',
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

/** Two by two on a phone, where four in a line would leave one by itself. */
export const date = style({});

globalStyle(`${date} [role="radiogroup"]`, {
  display: 'grid',
  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
  justifySelf: 'stretch',
});

globalStyle(`${date} [role="radiogroup"]`, {
  '@media': { [media.wide]: { display: 'flex', justifySelf: 'start' } },
});

/** Lighter than a button, being the way back and not the way on. */
export const change = style({
  minHeight: size.target,
  padding: 0,
  color: color.accent,
  fontWeight: font.weightStrong,
  textDecoration: 'underline',
  background: 'transparent',
  border: 0,
  cursor: 'pointer',
});

export const check = style({
  display: 'flex',
  alignItems: 'center',
  gap: space.sm,
  minHeight: size.target,
  fontWeight: font.weightStrong,
});

const nothing = { selectors: { '&:empty': { position: 'absolute' } } } as const;

export const news = style([nothing, { fontWeight: font.weightStrong }]);

export const failure = style([nothing, { color: color.danger, fontWeight: font.weightStrong }]);

/** At the bottom of the sheet, under a thumb, however long the form is. */
export const foot = style([stacked, { flexShrink: 0, gap: space.xs }]);

export const unfoot = style({ display: 'contents' });

export const question = style({
  display: 'grid',
  gap: space.sm,
  padding: space.sm,
  borderWidth: size.border,
  borderStyle: 'solid',
  borderColor: color.line,
  borderRadius: radius.control,
  fontWeight: font.weightStrong,
});

export const choices = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });
