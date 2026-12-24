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

/** The scripts that spell with joiners. No others have a use for one. */
const JOINING_SCRIPTS = [
  ...['Arabic', 'Syriac', 'Nko', 'Mongolian', 'Adlam', 'Hanifi_Rohingya', 'Mandaic'],
  ...['Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada'],
  ...['Malayalam', 'Sinhala', 'Myanmar', 'Khmer', 'Tibetan', 'Balinese', 'Javanese'],
];
/** Not the accents that all scripts share, which Unicode lists under some of these too. */
const JOINING = `(?![\\u0300-\\u036F])[${JOINING_SCRIPTS.map((script) => `\\p{scx=${script}}`).join('')}]`;
const SPELT = '[\\p{L}\\p{M}]';
const PICTURE = '[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\uFE0F]';
const JOINER = '[\\u200C\\u200D]';

/** Where a joiner does something: in the spelling of those scripts, and between emoji. */
const KEPT_JOINERS = [
  // After a letter or mark of such a script, before any other or at the end of a word.
  `(?<=${JOINING})(?<=${SPELT})${JOINER}(?=${SPELT})`,
  `(?<=${JOINING})(?<=\\p{M})${JOINER}`,
  // Before one of theirs, as where a word of another script takes an ending.
  `(?<=${SPELT})${JOINER}(?=${JOINING})(?=${SPELT})`,
  `(?<=${PICTURE})\\u200D(?=\\p{Extended_Pictographic})`,
];

const KEPT_OR_STRAY_JOINER = new RegExp(`(${KEPT_JOINERS.join('|')})|${JOINER}`, 'gu');

/**
 * Marks beyond the most that Unicode's own format for streams allows on one letter, which
 * is more than any language writes. To put a long run in order takes time that grows with
 * its square.
 */
const PILED_MARKS = /(\p{M}{30})\p{M}+/gu;

/**
 * Leaves out what cannot be seen, except where an emoji or a script needs it, and joins
 * accents to their letters. Marks that something unseen kept apart change places once it
 * has gone, which can leave a joiner with nothing to join. So this repeats until nothing
 * changes, and cleaning the result again changes nothing either.
 */
export function withoutInvisible(text: string): string {
  const cleaned = text
    .replace(PILED_MARKS, '$1')
    .normalize('NFC')
    .replace(KEPT_OR_UNSEEN, '$1')
    .replace(KEPT_OR_STRAY_JOINER, '$1')
    .replace(PILED_MARKS, '$1')
    .normalize('NFC');
  return cleaned === text ? text : withoutInvisible(cleaned);
}
