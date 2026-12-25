import type { Stub } from '#domain/stub.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import { hasAttributes, searchIndexOf, wordMatcher } from '#domain/stub-match.ts';
import { type LibraryEntry, MAX_SEARCHED_VIEWINGS } from '../ports/library.ts';

function hasWords({ title, viewings }: LibraryEntry, stub: Stub, text: string | undefined) {
  // Oldest first, as an entry has them.
  const searched = viewings.filter(({ reaction }) => reaction).slice(-MAX_SEARCHED_VIEWINGS);
  const reactions = [stub.reaction, ...searched.map(({ reaction }) => reaction)];
  const names = [title.name, title.originalName, ...title.alternativeNames];
  return wordMatcher(text)(searchIndexOf([...names, ...reactions, ...stub.tags]));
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
  if (!stub) return false;
  return (
    hasAttributes(title, stub, filter) &&
    wasWatched(entry, filter) &&
    hasWords(entry, stub, filter.text)
  );
}
