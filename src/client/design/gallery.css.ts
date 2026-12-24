import { assignVars, globalStyle, style } from '@vanilla-extract/css';
import { plain } from './themes/plain.ts';
import { tokens } from './tokens.css.ts';

const { font, size, space, text } = tokens;

globalStyle(':root[data-theme="plain"]', { vars: assignVars(tokens, plain), colorScheme: 'light' });

export const page = style({
  display: 'grid',
  gap: space.xxl,
  maxWidth: '100%',
  padding: space.md,
});

export const section = style({ display: 'grid', gap: space.md });

export const narrow = style([section, { maxWidth: size.sheet }]);

export const heading = style({ fontSize: text.lg, fontWeight: font.weightStrong });

export const row = style({ display: 'flex', flexWrap: 'wrap', gap: space.sm });

export const stubs = style({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, calc(${space.xxxl} * 4)), 1fr))`,
  gap: space.md,
});
