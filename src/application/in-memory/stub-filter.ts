import { foldWord, wordsIn } from '#domain/search-text.ts';
import type { Stub } from '#domain/stub.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import { type LibraryEntry, MAX_SEARCHED_VIEWINGS } from '../ports/library.ts';

function hasWords({ title, viewings }: LibraryEntry, stub: Stub, text: string): boolean {
  if (text.trim() === '') return true;
  const wanted = wordsIn(text).map(foldWord);
  const unfinished = wanted.pop();
  if (unfinished === undefined) return false;

  // Oldest first, as an entry has them.
  const searched = viewings.filter(({ reaction }) => reaction).slice(-MAX_SEARCHED_VIEWINGS);
  const reactions = [stub.reaction, ...searched.map(({ reaction }) => reaction)];
  const texts = [title.name, title.originalName, ...title.alternativeNames, ...reactions];
  const words = new Set(
    [...texts, ...stub.tags].flatMap((each) => wordsIn(each ?? '').map(foldWord)),
  );
  return (
    wanted.every((word) => words.has(word)) &&
    [...words].some((word) => word.startsWith(unfinished))
  );
}

function hasRating(rating: number | null, { minRating, maxRating }: StubFilter): boolean {
  if (minRating === undefined && maxRating === undefined) return true;
  return rating !== null && rating >= (minRating ?? rating) && rating <= (maxRating ?? rating);
}

function wasWatched(entry: LibraryEntry, { watchedFrom, watchedTo }: StubFilter): boolean {
  if (watchedFrom === undefined && watchedTo === undefined) return true;
  return entry.viewings.some(
    ({ watchedOn }) =>
      watchedOn !== null &&
      watchedOn >= (watchedFrom ?? watchedOn) &&
      watchedOn <= (watchedTo ?? watchedOn),
  );
}

export function passes(entry: LibraryEntry, filter: StubFilter): boolean {
  const { title, stub } = entry;
  const { text = '', statuses, kind = title.kind, genre, tag, language } = filter;
  if (!stub) return false;
  return (
    (statuses?.includes(stub.status) ?? true) &&
    title.kind === kind &&
    (genre === undefined || title.genres.includes(genre)) &&
    (tag === undefined || stub.tags.includes(tag)) &&
    (language === undefined || title.originalLanguage === language) &&
    hasRating(stub.rating, filter) &&
    wasWatched(entry, filter) &&
    hasWords(entry, stub, text)
  );
}
