import { globalStyle, style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, radius, size, space, text } = tokens;

export const frame = style({
  display: 'flex',
  flexDirection: 'column',
  minHeight: size.screen,
  '@media': {
    [media.wide]: {
      display: 'grid',
      // A phone on its side has its notch in the rail's share.
      gridTemplateColumns: `calc(${size.rail} + env(safe-area-inset-left)) minmax(0, 1fr)`,
      alignItems: 'start',
    },
  },
});

/** Before the page in the document, and below it on a phone. */
export const nav = style({
  order: 1,
  position: 'sticky',
  bottom: 0,
  zIndex: 1,
  backgroundColor: color.surface,
  paddingBottom: 'env(safe-area-inset-bottom)',
  paddingInline: 'env(safe-area-inset-left) env(safe-area-inset-right)',
  '@media': {
    [media.wide]: {
      order: 0,
      top: 0,
      bottom: 'auto',
      alignSelf: 'stretch',
      height: size.screen,
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: space.xl,
      padding: space.md,
      paddingLeft: `max(${space.md}, env(safe-area-inset-left))`,
    },
  },
});

export const wordmark = style({
  display: 'none',
  paddingInline: space.sm,
  paddingTop: space.xs,
  fontSize: text.xl,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
  overflowWrap: 'anywhere',
  '@media': { [media.wide]: { display: 'block' } },
});

export const tabs = style({
  display: 'grid',
  // Four in a row, or two rows of two where large text leaves no room for that.
  gridTemplateColumns: `repeat(auto-fit, minmax(${size.tab}, 1fr))`,
  gap: space.xxs,
  margin: 0,
  // Keeps the mark of the current tab clear of the edges of the screen.
  padding: space.xxs,
  listStyle: 'none',
  '@media': { [media.wide]: { gridTemplateColumns: 'minmax(0, 1fr)', padding: 0 } },
});

export const tab = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  minHeight: `calc(${size.target} + ${space.xs})`,
  paddingInline: space.xxs,
  // Holds the room for the mark of the current tab, so that nothing moves.
  border: `${size.border} solid transparent`,
  borderRadius: radius.control,
  color: color.muted,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  textAlign: 'center',
  textDecoration: 'none',
  overflowWrap: 'anywhere',
  touchAction: 'manipulation',
  selectors: {
    // All round, or with two rows a line would seem to belong to the tab above or below.
    '&[aria-current="page"]': {
      color: color.ink,
      backgroundColor: color.bg,
      borderColor: color.accent,
    },
    '&:focus-visible': { outlineOffset: `calc(-1 * ${size.focus})` },
  },
  '@media': {
    [media.wide]: {
      justifyContent: 'flex-start',
      minHeight: size.target,
      paddingInline: space.sm,
      border: 'none',
      fontSize: text.md,
      textAlign: 'start',
      selectors: { '&[aria-current="page"]': { backgroundColor: color.bg } },
    },
    // Backgrounds and colours are the system's there, and only a line shows which.
    [media.forcedColors]: {
      selectors: { '&[aria-current="page"]': { textDecoration: 'underline' } },
    },
  },
});

export const main = style({
  flex: 1,
  display: 'flex',
  flexDirection: 'column',
  gap: space.md,
  width: '100%',
  minWidth: 0,
  maxWidth: size.content,
  marginInline: 'auto',
  paddingTop: `max(${space.lg}, env(safe-area-inset-top))`,
  paddingBottom: space.xl,
  paddingInline: `max(${space.md}, env(safe-area-inset-left)) max(${space.md}, env(safe-area-inset-right))`,
  '@media': { [media.wide]: { paddingInline: space.xl } },
});

export const page = style({
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  gap: space.md,
});

export const heading = style({
  fontSize: `min(${text.xxl}, ${size.masthead})`,
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
  overflowWrap: 'anywhere',
});

/** A ticket is no wider than it reads well. */
export const ticket = style({ maxWidth: size.sheet });

export const link = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifySelf: 'start',
  minHeight: size.target,
  color: color.accent,
});

// Keeps what has focus in the page from hiding behind the bar. Not set as padding on the
// window, which would also scroll the page to reach the bar itself.
globalStyle(`${main} :is(a, button, input, textarea, select, [tabindex])`, {
  scrollMarginBottom: `calc(${size.target} + ${space.xl})`,
});

globalStyle('::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*)', {
  animationDuration: motion.fast,
  '@media': { [media.reducedMotion]: { animation: 'none' } },
});
