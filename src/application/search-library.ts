import type { ListStubs } from '#domain/stub-filter.ts';
import { reactionOf } from './cut-text.ts';
import { type ListStubsPorts, listStubs } from './list-stubs.ts';

export type SearchPorts = ListStubsPorts;

/**
 * The stubs that fit, with as much of each as an assistant needs to talk about it. What is
 * not known is null. The long texts of a title stay out, so that a full page stays small.
 */
export async function searchLibrary(ports: SearchPorts, input: ListStubs) {
  const { items, next } = await listStubs(ports, input);
  return {
    next,
    items: items.map(({ title, stub, lastWatchedOn, lastWatchedPrecision, isUpToDate }) => {
      const { id: titleId, kind, name, originalName, year, genres, originalLanguage } = title;
      const { status, rating, reaction, reasons, tags, whereWatched } = stub;
      return {
        ...{ titleId, kind, name, originalName, year, genres, originalLanguage },
        ...{ status, rating, ...reactionOf(reaction), reasons, tags, whereWatched },
        ...{ lastWatchedOn, lastWatchedPrecision, isUpToDate },
      };
    }),
  };
}
