import '@fontsource-variable/archivo/standard.css';
import { assignVars, globalStyle } from '@vanilla-extract/css';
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

globalStyle('h1, h2, h3, p, dl, dd', { margin: 0 });

globalStyle('button, input, textarea, select', { font: 'inherit', color: 'inherit' });

globalStyle(':focus-visible', {
  outline: `${tokens.size.focus} solid ${tokens.color.accent}`,
  outlineOffset: tokens.size.focus,
});

// Focus that was moved for someone who pressed, until a key is used (arrival-focus.ts).
globalStyle(':root [data-quiet]:focus-visible', { outline: 'none', boxShadow: 'none' });
