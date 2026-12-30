import { assignVars, globalStyle, style } from '@vanilla-extract/css';
import { sectionHeading } from './headings.ts';
import { plain } from './themes/plain.ts';
import { tokens } from './tokens.css.ts';

const { color, size, space, text } = tokens;

export const heading = style(sectionHeading);

globalStyle(':root[data-theme="plain"]', { vars: assignVars(tokens, plain), colorScheme: 'light' });

export const page = style({
  display: 'grid',
  gap: space.xxl,
  maxWidth: '100%',
  padding: space.md,
});

export const section = style({ display: 'grid', gap: space.md });

export const narrow = style([section, { maxWidth: size.measure }]);

export const variant = style({ display: 'grid', gap: space.xs });

export const variantName = style({ margin: 0, color: color.muted, fontSize: text.sm });

export const row = style({ display: 'flex', flexWrap: 'wrap', gap: space.sm });

export const stubs = style({
  display: 'grid',
  gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size.column}), 1fr))`,
  gap: space.md,
});
