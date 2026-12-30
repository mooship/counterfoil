import '@fontsource-variable/archivo/standard.css';
import { assignVars, globalStyle } from '@vanilla-extract/css';
import { tabEdge } from '../frame/tab-edge.ts';
import { media } from './media.ts';
import { dark } from './themes/dark.ts';
import { light } from './themes/light.ts';
import { tokens } from './tokens.css.ts';

const darkStyle = { vars: assignVars(tokens, dark), colorScheme: 'dark' };

globalStyle(':root, [data-theme="light"]', {
  vars: assignVars(tokens, light),
  colorScheme: 'light',
});
globalStyle('[data-theme="dark"]', darkStyle);
globalStyle(':root:not([data-theme])', { '@media': { [media.dark]: darkStyle } });

globalStyle('*, *::before, *::after', { boxSizing: 'border-box' });

// No bounce past the ends of the page, which in an installed app shows that there is a page, and
// the text keeps its size when a phone is turned.
globalStyle('html', {
  overscrollBehavior: 'none',
  WebkitTextSizeAdjust: '100%',
  // What is pressed says so itself, below, and not by a box drawn over it.
  WebkitTapHighlightColor: 'transparent',
  // On a desktop room is kept for a scrollbar, or one that comes with the library would move
  // the page. A phone's lies over the page, and a narrow window keeps all of its width.
  '@media': { [media.wide]: { scrollbarGutter: 'stable' } },
});

globalStyle('body', { margin: 0 });

globalStyle('body, [data-theme]', {
  backgroundColor: tokens.color.bg,
  color: tokens.color.ink,
  fontFamily: tokens.font.family,
  fontSize: tokens.text.md,
  fontWeight: tokens.font.weightBody,
  fontStretch: tokens.font.stretchBody,
  lineHeight: tokens.font.leadingBody,
});

globalStyle('h1, h2, h3, h4, p, dl, dd', { margin: 0 });

// No word is left alone on a last line.
globalStyle('h1, h2, h3, h4', { textWrap: 'balance' });
globalStyle('p, dd, li, blockquote', { textWrap: 'pretty' });

globalStyle('button, input, textarea, select', { font: 'inherit', color: 'inherit' });

// Everything that can be pressed answers alike, at once, and a long press selects no words on it.
// A stub is pressed through the link that lies over it, and answers in stub.css.ts.
const pressable = ':where(a, button, summary, label:has(input))';
globalStyle(pressable, {
  touchAction: 'manipulation',
  transitionProperty: 'opacity',
  transitionDuration: tokens.motion.fast,
});
globalStyle(`${pressable}:active:not([aria-disabled])`, { opacity: 0.6 });
globalStyle(':where(button, summary, label, nav a)', {
  WebkitUserSelect: 'none',
  userSelect: 'none',
  WebkitTouchCallout: 'none',
});

globalStyle(':focus-visible', {
  outline: `${tokens.size.focus} solid ${tokens.color.accent}`,
  outlineOffset: tokens.size.focus,
});

// What is typed in or chosen from has a border, and its ring takes the place of that: beside it, the
// two would be read as two outlines.
const field = ':is(textarea, select, input:not([type="checkbox"], [type="radio"]))';
globalStyle(`${field}:focus-visible`, { outlineOffset: `calc(-1 * ${tokens.size.border})` });

// No ring after a press (frame/pointer.ts), save on what is typed in or chosen from a list. The
// second is for choices, which are ringed round their label. The mark on the open title's stub is no ring.
globalStyle(
  `:root[data-pointer] :focus-visible:not(${field}, article [aria-current="page"]), :root[data-pointer] label:has(:focus-visible)`,
  { outline: 'none', boxShadow: 'none' },
);

/*
 * The bar of the frame, with nothing on it, while the scripts are on their way to a device that
 * was signed in (public/theme.js). Where and how large it is must match `foot` and `nav` in
 * frame/frame.css.ts. React takes it away by drawing into the page.
 */
const { border, word, target } = tokens.size;
const line = `${border} solid ${tokens.color.divider}`;

// A row is as high as a tab: the least it may be, or its words at their size in its edge.
const row = `max(${target} + ${tokens.space.xs}, ${tokens.text.sm} * ${tokens.font.leadingBody} + 2 * ${tabEdge})`;
const atSides = `2 * max(${tokens.space.md} - ${tabEdge}, env(safe-area-inset-left))`;
// A row where the bar is too narrow for so many tabs side by side, and nothing where it is not.
// The percentage is of the window's width, as padding has it, so this is padding and no height.
const rowBelow = (tabs: number, height: string) =>
  `min(${height}, max(0%, (${tabs} * ${word} + ${atSides} - 100%) * 999))`;
// Four tabs in one row, in two, or in four.
const rows = `${row} + ${rowBelow(4, row)} + ${rowBelow(2, `2 * ${row}`)}`;
globalStyle(':root[data-outline] #root:empty::before', {
  content: '',
  position: 'fixed',
  bottom: 0,
  insetInline: 0,
  paddingTop: `calc(${rows} + max(env(safe-area-inset-bottom), ${tokens.space.sm}) - ${tokens.space.sm})`,
  backgroundColor: tokens.color.surface,
  borderTop: line,
  '@media': {
    [media.wide]: {
      top: 0,
      insetInlineEnd: 'auto',
      width: `calc(${tokens.size.side} + env(safe-area-inset-left))`,
      height: tokens.size.screen,
      paddingTop: 0,
      borderTop: 0,
      borderInlineEnd: line,
    },
  },
});
