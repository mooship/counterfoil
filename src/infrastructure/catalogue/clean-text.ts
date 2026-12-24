/** A tag or comment, closed or not. A `<` before anything else is left, as in "<3". */
const MARKUP = /<!--[\s\S]*?(?:-->|$)|<[/!?]?[a-z][^<>]*>?/gi;
/** Line breaks and other control characters, which become spaces. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
/**
 * What cannot be seen, such as the controls that reverse the direction of text. The
 * two joiners stay, because Persian, Indic scripts and emoji are spelt with them.
 */
const INVISIBLE = /(?![\u200C\u200D])\p{Cf}/gu;

/**
 * For every name and word that a provider sends, which may be aimed at a reader or
 * a model (SPEC.md 5.6). Lengths are counted as `textSchema` counts them.
 */
export function cleanText(text: string, maxLength: number): string {
  let cleaned = text.toWellFormed().replace(BREAKS, ' ').replace(INVISIBLE, '');
  // Taking one tag out can join the halves of another.
  for (let before = ''; before !== cleaned; ) {
    before = cleaned;
    cleaned = cleaned.replace(MARKUP, '');
  }
  cleaned = cleaned.replace(/\s+/g, ' ').trim().normalize('NFC');
  // Half of a pair left at the end by the cut is dropped.
  return cleaned
    .slice(0, maxLength)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();
}
