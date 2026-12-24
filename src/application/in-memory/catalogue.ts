import type { ProviderId } from '#domain/catalogue.ts';
import { nameKey } from '#domain/search-text.ts';
import {
  CatalogueError,
  type CatalogueProvider,
  type CatalogueTitle,
} from '../ports/catalogue-provider.ts';

/** What tests of the use cases look titles up in. It keeps the same contract as the real ones. */
export function createInMemoryCatalogue(
  titles: readonly CatalogueTitle[],
  { isDown = false, id = 'wikidata' }: { isDown?: boolean; id?: ProviderId } = {},
): CatalogueProvider {
  const check = (signal: AbortSignal) => {
    signal.throwIfAborted();
    if (isDown) throw new CatalogueError(id, 'unavailable');
  };

  return {
    id,
    async search({ text, kind }, signal) {
      check(signal);
      const wanted = nameKey(text);
      return titles
        .filter(
          (title) =>
            wanted !== '' &&
            nameKey(title.name).includes(wanted) &&
            (kind === undefined || title.kind === kind),
        )
        .map(
          ({ alternativeNames, runtimeMinutes, overview, imageRef, seasons, ...found }) => found,
        );
    },
    async getTitle(externalId, signal) {
      check(signal);
      return titles.find((title) => title.externalId === externalId) ?? null;
    },
  };
}
