import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';

const { color, font, space, text } = tokens;

export const facts = style({ display: 'grid', gap: space.sm });

export const term = style({ fontSize: text.sm, color: color.muted });

/** Whatever an app wrote about itself breaks anywhere, so that it cannot push the page about. */
export const fact = style({ fontWeight: font.weightStrong, overflowWrap: 'anywhere' });

export const answers = style({ display: 'flex', flexWrap: 'wrap', gap: space.sm });
