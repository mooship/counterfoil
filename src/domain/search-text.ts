const word = /[\p{L}\p{N}\p{Co}][\p{L}\p{N}\p{Co}\p{M}]*/gu;

/** The words of a text, by the rule the search index uses: letters and digits, and nothing else. */
export function wordsIn(text: string): string[] {
  return text.match(word) ?? [];
}

/** Ignores case and diacritics, so that "Shōgun" and "shogun" are one word. */
export function foldWord(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Whether two names differ only in case, diacritics, spacing and punctuation. */
export function isSameName(one: string, other: string): boolean {
  const comparable = (name: string) => wordsIn(name).map(foldWord).join(' ');
  return comparable(one) !== '' && comparable(one) === comparable(other);
}
