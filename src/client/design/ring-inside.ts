import { tokens } from './tokens.css.ts';

/**
 * The focus ring of what is joined to its neighbours, which a ring outside would cross: drawn
 * inside, along its own corners. A band of the surface within it keeps the contrast where its
 * edge is of another colour, as a stub's is.
 */
export const ringInside = {
  outlineOffset: `calc(-1 * ${tokens.size.focus})`,
  boxShadow: `inset 0 0 0 calc(2 * ${tokens.size.focus}) ${tokens.color.surface}`,
};
