import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, space } = tokens;

/** Takes no room until there is something to say. */
export const status = style({ selectors: { '&:empty': { position: 'absolute' } } });

export const news = style([status, { fontWeight: font.weightStrong }]);

export const failure = style([news, { color: color.danger }]);

export const answer = style({
  display: 'grid',
  justifyItems: 'start',
  gap: space.sm,
  // Nor with nothing but empty lines in it.
  selectors: { '&:not(:has(:not(:empty)))': { position: 'absolute' } },
});
