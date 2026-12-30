import { style } from '@vanilla-extract/css';
import { aboveTickets } from '../design/above-tickets.ts';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, size, space } = tokens;

/** Above the tabs on a phone, and in the far corner of a wide screen. */
export const place = style({
  '@media': {
    [media.wide]: {
      position: 'fixed',
      zIndex: 1,
      insetInlineEnd: `max(${space.lg}, env(safe-area-inset-right))`,
      bottom: `max(${space.lg}, env(safe-area-inset-bottom))`,
      width: `min(${size.measureNarrow}, 100% - ${space.xxl})`,
      ...aboveTickets('saved'),
    },
  },
});

/** Takes no room until there is something to say. */
export const empty = style({ position: 'absolute' });

export const message = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.xs,
  paddingBlock: space.xs,
  paddingInline: `max(${space.md}, env(safe-area-inset-left)) max(${space.md}, env(safe-area-inset-right))`,
  backgroundColor: color.surface,
  // Torn along the top, as a ticket is.
  borderTop: `${size.stroke} dashed ${color.line}`,
  overflowWrap: 'anywhere',
  '@media': {
    [media.wide]: {
      paddingInline: space.md,
      border: `${size.border} solid ${color.line}`,
      borderTop: `${size.stroke} dashed ${color.line}`,
    },
  },
});

export const words = style({
  flex: `1 1 calc(${size.word} * 2)`,
  minWidth: 0,
  fontWeight: font.weightStrong,
});

export const failure = style({
  flexBasis: '100%',
  color: color.danger,
  selectors: { '&:empty': { position: 'absolute' } },
});

export const actions = style({ display: 'flex', flexWrap: 'wrap', gap: space.xs });
