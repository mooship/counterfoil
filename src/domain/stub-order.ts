/*
 * The screen draws its headings with this file, so it stays free of the schema library, which
 * the first load does without.
 */

/** How a list of stubs may be sorted, where it is not by newest viewing as it stands. */
export const STUB_ORDERS = ['latest', 'rating', 'name'] as const;
export type StubOrder = (typeof STUB_ORDERS)[number];

/*
 * One table folds letters for the SQL, the library in memory and the headings alike, so that
 * they cannot disagree. It takes away case, and the accents of Latin letters.
 */

/** Latin, Greek and Cyrillic letters. ASCII is left to `lower`, which both sides have. */
const FOLDED_RANGES = [
  [0xc0, 0x24f],
  [0x370, 0x52f],
  [0x1e00, 0x1eff],
] as const;

/** Letters that are no plain letter with a mark, but are looked for under one. */
const LOOKED_FOR_UNDER: Readonly<Record<string, string>> = {
  æ: 'a',
  đ: 'd',
  ð: 'd',
  ħ: 'h',
  ı: 'i',
  ł: 'l',
  ø: 'o',
  œ: 'o',
  ß: 's',
  ŧ: 't',
};

function foldedLetter(letter: string): string {
  const [base = letter] = letter.normalize('NFD');
  if (/[a-z]/i.test(base)) return base.toLowerCase();
  const lower = letter.toLowerCase();
  return LOOKED_FOR_UNDER[lower] ?? (lower.length === 1 ? lower : letter);
}

function foldingTable(): ReadonlyMap<string, string> {
  const letters = FOLDED_RANGES.flatMap(([first, last]) =>
    Array.from({ length: last - first + 1 }, (_, at) => String.fromCodePoint(first + at)),
  );
  return new Map(
    letters
      .map((letter) => [letter, foldedLetter(letter)] as const)
      .filter(([letter, folded]) => letter !== folded),
  );
}

const table = foldingTable();

/** For SQL: the letter at a place in the first stands for the one at that place in the second. */
export const foldedLetters = { from: [...table.keys()].join(''), to: [...table.values()].join('') };

const fold = (name: string) =>
  Array.from(name, (letter) =>
    letter < '\u0080' ? letter.toLowerCase() : (table.get(letter) ?? letter),
  ).join('');

/** A name, and the language of its title, which says what counts as an article in it. */
export type Named = { name: string; originalLanguage: string | null };

/** What may follow an article without being more of the name. */
export const SIGNS = ' !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~¡¿«»·‘’‚“”„‹›–—―•…';

/**
 * A name as it is sorted: without a leading article, where more of the name follows it. Hardly any
 * language but English starts a name with "The", so it is one in any. "A" and "An" are words of
 * other languages too, and are left unless the title is in English. `listings.ts` does the same.
 */
function withoutArticle({ name, originalLanguage }: Named): string {
  const isEnglish = /^(en(-.*)?|english)$/i.test(originalLanguage ?? '');
  const article = (isEnglish ? /^(the|an?) +/i : /^the +/i).exec(name);
  if (!article) return name;
  const rest = name.slice(article[0].length);
  return Array.from(rest).every((letter) => SIGNS.includes(letter)) ? name : rest;
}

/** What names are sorted by: those that start with a to z, and then all the others. */
export function nameSortKey(named: Named): string {
  const folded = fold(withoutArticle(named));
  return `${/^[a-z]/.test(folded) ? '0' : '1'}${folded}`;
}

/** By code point, which is how the database compares text. */
function compareText(one: string, other: string): number {
  const left = Array.from(one);
  const right = Array.from(other);
  for (const [at, letter] of left.entries()) {
    const against = right[at];
    if (against === undefined) return 1;
    if (letter !== against) return (letter.codePointAt(0) ?? 0) - (against.codePointAt(0) ?? 0);
  }
  return left.length - right.length;
}

export const compareNames = (one: Named, other: Named): number =>
  compareText(nameSortKey(one), nameSortKey(other));

/** The heading that a name stands under from A to Z. */
export function letterOf(named: Named): string {
  const [rank, first = ''] = nameSortKey(named);
  return rank === '0' ? first.toUpperCase() : '#';
}

/**
 * What a stub is sorted by before its name, highest first and null last. Of the two that
 * "latest" can give, a date is higher than a rating, so those without one come after.
 */
export function sortedBy(
  order: StubOrder,
  { rating, lastWatchedOn }: { rating: number | null; lastWatchedOn: string | null },
): string | number | null {
  if (order === 'name') return null;
  return order === 'latest' ? (lastWatchedOn ?? rating) : rating;
}
