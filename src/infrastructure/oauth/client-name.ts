import { cleanText } from '../catalogue/clean-text.ts';

const LONGEST_NAME = 60;

/**
 * Double quotation marks of every script, what passes for one, and single ones side by side,
 * which look like one. A name is shown between such marks, and could close them.
 */
const DOUBLE_QUOTES = /[[\p{Quotation_Mark}--['‘’‚‛‹›]]❝❞🙶🙷🙸〃ʺˮ״]|['‘’‚‛‹›`´′‵ʹʻʼʽˋˊ]{2,}/gv;

/**
 * An app's name for itself, fit to be shown. Whoever made the app chose it, so
 * markup, invisible characters and controls that reverse text are taken out, and
 * letters in disguise, such as `𝗖`, become the ones they pass for. A look-alike in
 * another alphabet stays, and double quotation marks become single ones. It misleads no more than an app that simply calls itself
 * by another's name, which nothing here can tell, so the page says so of every name.
 */
export function clientNameFrom(name: string | undefined): string {
  const plain = (name ?? '').slice(0, 4 * LONGEST_NAME).normalize('NFKC');
  // Last, as cleaning can bring two single ones together.
  return cleanText(plain, LONGEST_NAME).replace(DOUBLE_QUOTES, "'") || 'An app without a name';
}
