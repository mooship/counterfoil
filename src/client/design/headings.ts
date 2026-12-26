import { tokens } from './tokens.css.ts';

const { font, size, text } = tokens;

const display = {
  fontWeight: font.weightDisplay,
  fontStretch: font.stretchDisplay,
  lineHeight: font.leadingDisplay,
} as const;

/*
 * Rules and not classes: a class shared between parts of the first load would cost it a file.
 */

/** The name of the app, or of a page that belongs to nothing else. */
export const masthead = { ...display, fontSize: `min(${text.xxxl}, ${size.masthead})` } as const;

/** The name of a screen that stands alone, or of one among the tabs. */
export const pageHeading = { ...display, fontSize: `min(${text.xxl}, ${size.masthead})` } as const;

/** Every heading under it: of a section, a sheet, or what a blank ticket says. */
export const sectionHeading = {
  ...display,
  fontSize: `min(${text.xl}, ${size.headline})`,
} as const;
