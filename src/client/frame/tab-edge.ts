import { tokens } from '../design/tokens.css.ts';

/** Around a tab's fill: room for the focus ring, and a gap between the two. */
export const tabEdge = `calc(${tokens.size.focus} + ${tokens.space.xxs})`;
