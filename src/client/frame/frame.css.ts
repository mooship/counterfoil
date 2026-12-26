import { globalStyle, style } from '@vanilla-extract/css';
import { pageHeading } from '../design/headings.ts';
import { hover, media } from '../design/media.ts';
import { tokens } from '../design/tokens.css.ts';
import { tabEdge } from './tab-edge.ts';

const { color, font, motion, radius, shadow, size, space, text } = tokens;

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

/** What scrolls does not show behind the clock, where the page reaches up to it. */
globalStyle(`${frame}::before`, {
  content: '',
  position: 'fixed',
  zIndex: 1,
  top: 0,
  insetInline: 0,
  height: 'env(safe-area-inset-top)',
  backgroundColor: color.bg,
});

/** The tabs and what was last saved: before the page in the document, and below it on a phone. */
export const foot = style({
  order: 1,
  position: 'sticky',
  bottom: 0,
  zIndex: 1,
  // Each then has its own place beside the page.
  '@media': { [media.wide]: { display: 'contents' } },
});

export const nav = style({
  backgroundColor: color.surface,
  borderTop: `${size.border} solid ${color.divider}`,
  // The bar that an iPhone draws there needs less than all of its inset, and less than that looks
  // like a hole under the tabs. Without an inset this is below nothing, and so nothing.
  paddingBottom: `calc(env(safe-area-inset-bottom) - ${space.sm})`,
  // The fill of the first tab starts where the page does.
  paddingInline: `max(${space.md} - ${tabEdge}, env(safe-area-inset-left)) max(${space.md} - ${tabEdge}, env(safe-area-inset-right))`,
  '@media': {
    [media.wide]: {
      position: 'sticky',
      top: 0,
      zIndex: 1,
      alignSelf: 'stretch',
      height: size.screen,
      overflowY: 'auto',
      display: 'flex',
      flexDirection: 'column',
      gap: space.xl,
      borderTop: 0,
      borderInlineEnd: `${size.border} solid ${color.divider}`,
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
  // None at the sides, or a name would break in two on the narrowest phones.
  paddingInline: 0,
  border: `${tabEdge} solid transparent`,
  borderRadius: `calc(${radius.control} + ${tabEdge})`,
  backgroundClip: 'padding-box',
  color: color.muted,
  fontSize: text.sm,
  fontWeight: font.weightStrong,
  textAlign: 'center',
  textDecoration: 'none',
  overflowWrap: 'anywhere',
  selectors: {
    // Filled, which no focus ring looks like, and unmistakable in one row or two.
    '&[aria-current]': { color: color.bg, backgroundColor: color.ink },
    '&:focus-visible': { outlineOffset: `calc(-1 * ${size.focus})` },
  },
  '@media': {
    [hover]: { selectors: { '&:hover:not([aria-current])': { color: color.ink } } },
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
      selectors: { '&[aria-current]': { textDecoration: 'underline' } },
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
  '@media': {
    // The rail has the inset on its own side.
    [media.wide]: { paddingInline: `${space.xl} max(${space.xl}, env(safe-area-inset-right))` },
  },
});

/** A tab with a page beside it, each in a column of its own under the notice. */
export const split = style([
  main,
  {
    display: 'grid',
    gridTemplateColumns: `minmax(${size.column}, 1fr) minmax(0, ${size.sheet})`,
    gridTemplateRows: 'auto auto 1fr',
    alignItems: 'start',
    columnGap: space.xl,
    rowGap: 0,
    maxWidth: `calc(${size.content} + ${size.sheet})`,
    paddingBottom: 0,
  },
]);

/** What is said above every page about the changes that are still to be sent. */
export const notice = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: `0 ${space.md}`,
  padding: `${space.xxs} ${space.sm}`,
  borderRadius: radius.control,
  border: `${size.border} solid ${color.line}`,
  backgroundColor: color.surface,
  fontSize: text.sm,
});

const stacked = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr)',
  alignContent: 'start',
  gap: space.md,
} as const;

export const page = style(stacked);

globalStyle(`${split} > [role="status"], ${split} > ${notice}`, { gridColumn: '1 / -1' });
globalStyle(`${split} > [role="status"]:not(:empty), ${split} > ${notice}`, {
  marginBottom: space.md,
});
globalStyle(`${split} > ${page}`, { gridRow: 3, gridColumn: 1, paddingBottom: space.xl });

/** Stays while the list scrolls, and scrolls by itself. */
export const aside = style({
  ...stacked,
  gridRow: 3,
  gridColumn: 2,
  position: 'sticky',
  top: 0,
  maxHeight: size.screen,
  overflowY: 'auto',
  overscrollBehavior: 'contain',
  // Room for focus rings, which the scrolling edge would cut.
  padding: `0 ${space.xs} ${space.xl}`,
});

/** Heard and reached by keyboard, and drawn only while it has focus. */
export const skip = style({
  position: 'fixed',
  clipPath: 'inset(50%)',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  width: '1%',
  selectors: {
    '&:focus': {
      clipPath: 'none',
      width: 'auto',
      zIndex: 2,
      top: space.xs,
      insetInlineStart: `calc(${size.rail} + ${space.xl})`,
      padding: space.sm,
      borderRadius: radius.control,
      backgroundColor: color.surface,
      color: color.accent,
      boxShadow: shadow.raised,
    },
  },
});

/** Further from what it is the name of than the parts of that are from each other. */
export const heading = style({
  ...pageHeading,
  marginBlockEnd: space.xs,
  overflowWrap: 'anywhere',
});

/** A ticket is no wider than it reads well. */
export const ticket = style({ maxWidth: size.sheet });

/** The way back from a page that belongs to a tab, as an installed app has no button for it. */
export const above = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifySelf: 'start',
  minHeight: size.target,
  color: color.accent,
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
      borderWidth: `0 0 ${size.stroke} ${size.stroke}`,
      borderColor: 'currentColor',
      transform: 'rotate(45deg)',
    },
  },
});

// Keeps what has focus in the page from hiding behind the bar, however tall that has grown
// (keep-clear.ts). Not set as padding on the window, which would also scroll the page to reach the
// bar itself.
globalStyle(`${main} :is(a, button, input, textarea, select, [tabindex])`, {
  scrollMarginBottom: `calc(var(--bar, ${size.target}) + ${space.xl})`,
});

globalStyle('::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*)', {
  animationDuration: motion.fast,
  '@media': { [media.reducedMotion]: { animation: 'none' } },
});

/** A ticket that moves from the list to its page takes longer than a fade, to be followed. */
globalStyle('::view-transition-group(.ticket)', {
  animationDuration: motion.slow,
  animationTimingFunction: motion.ease,
  '@media': { [media.reducedMotion]: { animation: 'none' } },
});
