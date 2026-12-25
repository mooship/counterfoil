const word = /[\p{L}\p{N}\p{Co}\p{M}]+/gu;

/** The marks that FTS5 leaves out wherever they stand. It keeps every other mark. */
const ignoredMarks =
  /[\u0300-\u0304\u0306-\u030c\u030f\u0311\u031b\u0323-\u0328\u032d\u032e\u0330\u0331]/g;

/**
 * Makes words the same that the search index takes to be the same. FTS5 ignores case,
 * and the accents on Latin letters, but not those of other scripts: "shogun" is
 * "Shōgun", and "мои" is not "мой". A few rare capitals, added to Unicode since FTS5
 * was written, are folded here and not there.
 */
export function foldWord(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replaceAll('ς', 'σ')
    .replace(/[^\P{L}a-z]/gu, (letter) => {
      const [base = letter, ...marks] = letter.normalize('NFD');
      return marks.length > 0 && /[a-z]/.test(base) ? base : letter;
    })
    .replace(ignoredMarks, '');
}

/** The words of a text, by the rule the search index uses: letters, digits and their marks. */
export function wordsIn(text: string): string[] {
  // A stray accent is no word, as nothing is left of it once folded.
  return (text.normalize('NFC').match(word) ?? []).filter((found) => foldWord(found) !== '');
}

/** The same words as `wordsIn`, each folded, in one pass over the text. */
export function foldedWordsIn(text: string): string[] {
  return foldWord(text).match(word) ?? [];
}

/**
 * What names share if they differ only in case, accents, spacing and punctuation. A
 * name with no words, such as "+", is only the same as itself.
 */
export function nameKey(name: string): string {
  return wordsIn(name).map(foldWord).join(' ') || name;
}

/** Whether the name has every word of the text, the last of which may be unfinished. */
export function holdsWords(name: string, text: string): boolean {
  const own = wordsIn(name).map(foldWord);
  const wanted = wordsIn(text).map(foldWord);
  const last = wanted.pop();
  if (last === undefined) return false;
  return wanted.every((word) => own.includes(word)) && own.some((word) => word.startsWith(last));
}
