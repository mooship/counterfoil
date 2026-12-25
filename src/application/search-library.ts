import type { ListStubs } from '#domain/stub-filter.ts';
import { reactionOf } from './cut-text.ts';
import type { Library } from './ports/library.ts';

export type SearchPorts = { library: Pick<Library, 'listStubs'> };

/**
 * The stubs that fit, with as much of each as an assistant needs to talk about it. What is
 * not known is null. The long texts of a title stay out, so that a full page stays small.
 */
export async function searchLibrary({ library }: SearchPorts, input: ListStubs) {
  const { limit, after, ...filter } = input;
  const { items, next } = await library.listStubs(filter, { limit, after });
  return {
    next,
    items: items.map(({ title, stub, lastWatchedOn, lastWatchedPrecision }) => {
      const { id: titleId, kind, name, originalName, year, genres, originalLanguage } = title;
      const { status, rating, reaction, tags, whereWatched } = stub;
      return {
        ...{ titleId, kind, name, originalName, year, genres, originalLanguage },
        ...{ status, rating, ...reactionOf(reaction), tags, whereWatched },
        ...{ lastWatchedOn, lastWatchedPrecision },
      };
    }),
  };
}
