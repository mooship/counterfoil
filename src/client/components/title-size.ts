export type TitleSize = 'short' | 'medium' | 'long';

/** One long word needs as much room as a long title, because it cannot wrap early. */
export function titleSizeFor(name: string): TitleSize {
  const longestWord = Math.max(...name.split(/\s+/).map((word) => word.length));
  if (name.length <= 20 && longestWord <= 10) return 'short';
  if (name.length <= 44 && longestWord <= 14) return 'medium';
  return 'long';
}
