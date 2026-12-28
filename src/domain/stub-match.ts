import { foldedWordsIn } from './search-text.ts';
import type { Stub } from './stub.ts';
import type { StubFilter } from './stub-filter.ts';
import type { Title } from './title.ts';

/*
 * What fits a search, for whoever holds the stubs: the in-memory library, and the screen that
 * searches what it has already loaded. The database follows the same rule with its own index.
 */

/** The words of some texts, folded, each between spaces, so that a search is quick to repeat. */
export function searchIndexOf(texts: readonly (string | null)[]): string {
  const words = texts.flatMap((text) => (text ? foldedWordsIn(text) : []));
  return ` ${words.join(' ')} `;
}

/**
 * Whether an index holds these words, the last of which may be unfinished. Blank text finds
 * everything, and text with no letters or digits finds nothing.
 */
export function wordMatcher(text = ''): (index: string) => boolean {
  if (text.trim() === '') return () => true;
  const wanted = foldedWordsIn(text);
  const unfinished = wanted.pop();
  if (unfinished === undefined) return () => false;
  const needed = [...wanted.map((word) => ` ${word} `), ` ${unfinished}`];
  return (index) => needed.every((part) => index.includes(part));
}

/** All of a filter but its words and its dates. */
export function hasAttributes(
  title: Pick<Title, 'kind' | 'genres' | 'originalLanguage'>,
  stub: Pick<Stub, 'status' | 'rating' | 'reasons' | 'tags'>,
  filter: StubFilter,
): boolean {
  const { statuses, kind, minRating, maxRating, genre, tag, reason, language } = filter;
  const { rating } = stub;
  const isRated = minRating !== undefined || maxRating !== undefined;
  return (
    (statuses?.includes(stub.status) ?? true) &&
    (kind === undefined || title.kind === kind) &&
    (genre === undefined || title.genres.includes(genre)) &&
    (tag === undefined || stub.tags.includes(tag)) &&
    (reason === undefined || stub.reasons.includes(reason)) &&
    (language === undefined || title.originalLanguage === language) &&
    (!isRated ||
      (rating !== null && rating >= (minRating ?? rating) && rating <= (maxRating ?? rating)))
  );
}
