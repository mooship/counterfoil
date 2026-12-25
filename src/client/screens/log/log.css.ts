import { style } from '@vanilla-extract/css';
import { media } from '../../design/media.ts';
import { tokens } from '../../design/tokens.css.ts';

const { color, font, radius, size, space, text } = tokens;

const stacked = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
} as const;

export const form = style(stacked);
export const fields = style(stacked);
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

export const rating = style({ display: 'grid', justifyItems: 'start', gap: space.xs });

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
export const foot = style([
  stacked,
  {
    position: 'sticky',
    bottom: `calc(-1 * max(${space.lg}, env(safe-area-inset-bottom)))`,
    zIndex: 1,
    gap: space.xs,
    marginBottom: `calc(-1 * max(${space.lg}, env(safe-area-inset-bottom)))`,
    paddingTop: space.sm,
    paddingBottom: `max(${space.lg}, env(safe-area-inset-bottom))`,
    backgroundColor: color.surface,
    // With very large text it would take much of the sheet, and cover the field in focus.
    '@container': { [media.cramped]: { position: 'static' } },
  },
]);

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
