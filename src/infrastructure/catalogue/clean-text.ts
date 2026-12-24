/** A comment, closed or not. */
const COMMENT = /<!--[\s\S]*?(?:-->|$)/g;
/** How a tag starts. A `<` before anything else is left, as in "<3". */
const TAG_START = /^<(?:[!?]|\/?[a-z])/i;
/** Line breaks and other control characters, which become spaces. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
/**
 * What cannot be seen: controls that reverse the direction of text, variation
 * selectors and tags that can spell out hidden words, and fillers that look blank.
 * The two joiners are judged apart.
 */
const INVISIBLE = /(?![\u200C\u200D])[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
/** A joiner that is not between letters. Persian and Indic scripts spell with those that are. */
const STRAY_JOINER = /(?<![\p{L}\p{M}])[\u200C\u200D]|[\u200C\u200D](?![\p{L}\p{M}])/gu;
/**
 * More marks on one letter than any language writes. A long run of them takes time that
 * grows with its square to normalise.
 */
const PILED_MARKS = /(\p{M}{8})\p{M}+/gu;
/** How much of a value is read, as a multiple of the length that is kept. */
const READ_PER_KEPT = 2;

/**
 * Takes tags out in one pass. A `>` closes the latest `<`, so that the halves of a tag
 * which another tag kept apart are seen once it has gone. A tag left open takes all
 * that follows it.
 */
function withoutTags(text: string): string {
  const kept: string[] = [];
  const opened: number[] = [];
  const startsTag = (at: number) => TAG_START.test(kept.slice(at, at + 3).join(''));
  for (const character of text) {
    if (character === '>') {
      const at = opened.pop();
      if (at !== undefined && startsTag(at)) {
        kept.length = at;
        continue;
      }
    }
    if (character === '<') opened.push(kept.length);
    kept.push(character);
  }
  const unclosed = opened.find(startsTag);
  return kept.slice(0, unclosed).join('');
}

/** No more than this many code units, without half of a pair at the end. */
function cut(text: string, length: number): string {
  if (text.length <= length) return text;
  return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
}

/**
 * For every name and word that a provider sends, which may be aimed at a reader or
 * a model (SPEC.md 5.6). Lengths are counted as `textSchema` counts them.
 *
 * A value can be as long as a whole answer, and no timeout stops this work, so it is
 * cut before anything else is done to it.
 */
export function cleanText(text: string, maxLength: number): string {
  const visible = cut(text, maxLength * READ_PER_KEPT)
    .toWellFormed()
    .replace(BREAKS, ' ')
    .replace(INVISIBLE, '')
    .replace(STRAY_JOINER, '')
    .replace(PILED_MARKS, '$1')
    .replace(COMMENT, '');
  const cleaned = withoutTags(visible).replace(/\s+/g, ' ').trim().normalize('NFC');
  return cut(cleaned, maxLength).trim();
}
