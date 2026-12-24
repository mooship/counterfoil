import { style } from '@vanilla-extract/css';
import { tokens } from '../design/tokens.css.ts';
import * as page from '../sign-in/page.css.ts';

const { color, font, space, text } = tokens;

/** An instance can have any name, so it may break anywhere too. */
export const heading = style([page.heading, { overflowWrap: 'anywhere' }]);

export const facts = style({ display: 'grid', gap: space.sm });

export const term = style({ fontSize: text.sm, color: color.muted });

/** Whatever an app wrote about itself breaks anywhere, so that it cannot push the page about. */
export const fact = style({ fontWeight: font.weightStrong, overflowWrap: 'anywhere' });

export const address = style({ fontSize: text.sm, color: color.muted, overflowWrap: 'anywhere' });

export const warning = style({ fontWeight: font.weightStrong });

/** Takes no room until there is something to say. */
export const news = style({ selectors: { '&:not(:empty)': { marginBlockEnd: space.sm } } });

export const failure = style([page.failure, news]);

export const answers = style({ display: 'flex', flexWrap: 'wrap', gap: space.sm });
