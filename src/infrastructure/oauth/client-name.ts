import { cleanText } from '../catalogue/clean-text.ts';

const LONGEST_NAME = 60;

/**
 * An app's name for itself, fit to be shown. Whoever made the app chose it, so
 * markup, invisible characters and controls that reverse text are taken out, and
 * letters in disguise, such as `𝗖`, become the ones they pass for. A look-alike in
 * another alphabet stays. It misleads no more than an app that simply calls itself
 * by another's name, which nothing here can tell, so the page says so of every name.
 */
export function clientNameFrom(name: string | undefined): string {
  const plain = (name ?? '').slice(0, 4 * LONGEST_NAME).normalize('NFKC');
  return cleanText(plain, LONGEST_NAME) || 'An app without a name';
}
