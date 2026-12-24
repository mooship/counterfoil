/*
 * What cannot be seen can still be read by a model: controls that reverse the direction
 * of text, variation selectors and tags that spell out hidden words, and fillers that
 * look blank. Some of the same characters are how real text is written, and stay.
 */

/** The only flags that emoji spell with tags: England, Scotland and Wales. */
const FLAG =
  '\\u{1F3F4}\\u{E0067}\\u{E0062}(?:\\u{E0065}\\u{E006E}\\u{E0067}|\\u{E0073}\\u{E0063}\\u{E0074}|\\u{E0077}\\u{E006C}\\u{E0073})\\u{E007F}';
/** A selector that says to show the character before it as a picture, or as text. */
const PRESENTATION = '(?<=\\p{Emoji})[\\uFE0E\\uFE0F]';
/** Signs of Arabic and Syriac that are format characters, but can be seen. */
const SEEN_SIGNS = '\\u0600-\\u0605\\u06DD\\u070F\\u0890\\u0891\\u08E2\\u{110BD}\\u{110CD}';
/** The two joiners are judged apart. */
const UNSEEN = `(?![\\u200C\\u200D${SEEN_SIGNS}])[\\p{Cf}\\p{Default_Ignorable_Code_Point}]`;

const KEPT_OR_UNSEEN = new RegExp(`(${FLAG}|${PRESENTATION})|${UNSEEN}`, 'gu');

/**
 * A joiner that joins nothing. Persian and Indic scripts spell with those after a mark
 * or between letters, and emoji are joined into one with the other.
 */
const STRAY_JOINER = new RegExp(
  [
    // Not between letters, unless a mark comes before it or it joins two pictures.
    '(?<![\\p{M}\\p{L}\\p{Extended_Pictographic}\\p{Emoji_Modifier}])[\\u200C\\u200D]',
    '(?<![\\p{M}\\p{Extended_Pictographic}\\p{Emoji_Modifier}])[\\u200C\\u200D](?![\\p{L}\\p{M}])',
    '(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}])(?:\\u200C|\\u200D(?!\\p{Extended_Pictographic}))',
  ].join('|'),
  'gu',
);

/** Leaves out what cannot be seen, except where an emoji or a script needs it. */
export function withoutInvisible(text: string): string {
  return text.replace(KEPT_OR_UNSEEN, '$1').replace(STRAY_JOINER, '');
}
