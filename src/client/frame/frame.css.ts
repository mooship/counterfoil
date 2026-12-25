import { globalStyle, style } from '@vanilla-extract/css';
import { media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';

const { color, font, motion, radius, size, space, text } = tokens;

/** Around a tab's fill: room for the focus ring, and a gap between the two. */
const tabEdge = `calc(${size.focus} + ${space.xxs})`;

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
  paddingInline: `calc(${space.sm} + ${tabEdge})`,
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
  margin: 0,
  padding: 0,
  listStyle: 'none',
  '@media': { [media.wide]: { gridTemplateColumns: 'minmax(0, 1fr)' } },
});

export const tab = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '100%',
  minHeight: `calc(${size.target} + ${space.xs})`,
  paddingInline: space.xxs,
  border: `${tabEdge} solid transparent`,
  borderRadius: `calc(${radius.control} + ${tabEdge})`,
  backgroundClip: 'padding-box',
  color: color.muted,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  textAlign: 'center',
  textDecoration: 'none',
  overflowWrap: 'anywhere',
  touchAction: 'manipulation',
  selectors: {
    // Filled, which no focus ring looks like, and unmistakable in one row or two.
    '&[aria-current="page"]': { color: color.bg, backgroundColor: color.ink },
    '&:focus-visible': { outlineOffset: `calc(-1 * ${size.focus})` },
  },
  '@media': {
    [media.wide]: {
      justifyContent: 'flex-start',
      paddingInline: space.sm,
      fontSize: text.md,
      textAlign: 'start',
    },
    // Backgrounds and colours are the system's there, and only a line shows which.
    [media.forcedColors]: {
      // A clear border is drawn there, and would box every tab heavily.
      borderWidth: 0,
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

/** The way back from a page that belongs to a tab, as an installed app has no button for it. */
export const above = style([
  link,
  {
    gap: space.xs,
    marginBlockEnd: `calc(-1 * ${space.sm})`,
    textDecoration: 'none',
    fontWeight: font.weightStrong,
    selectors: {
      '&::before': {
        content: '',
        width: space.xs,
        height: space.xs,
        marginInlineStart: size.border,
        borderStyle: 'solid',
        borderWidth: `0 0 ${size.focus} ${size.focus}`,
        borderColor: 'currentColor',
        transform: 'rotate(45deg) scale(0.8)',
      },
    },
  },
]);

// Keeps what has focus in the page from hiding behind the bar. Not set as padding on the
// window, which would also scroll the page to reach the bar itself.
globalStyle(`${main} :is(a, button, input, textarea, select, [tabindex])`, {
  scrollMarginBottom: `calc(${size.target} + ${space.xl})`,
});

globalStyle('::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*)', {
  animationDuration: motion.fast,
  '@media': { [media.reducedMotion]: { animation: 'none' } },
});
