import type { CatalogueQuery } from '#domain/catalogue.ts';
import { externalIdKey } from '#domain/title.ts';
import { PRECEDENCE } from './credits.ts';
import type { Catalogues } from './ports/catalogue-provider.ts';
import type { Library } from './ports/library.ts';
import { searchCatalogues } from './search-catalogues.ts';

/**
 * Searches the catalogues, and says which of the matches the library has. That is known
 * by their external IDs only, so a title typed by hand and never linked is not noticed.
 */
export async function findInCatalogues(
  {
    catalogues,
    library,
  }: {
    catalogues: Catalogues;
    library: Pick<Library, 'findEntriesByExternalId'>;
  },
  query: CatalogueQuery,
  signal: AbortSignal,
) {
  const { matches, failures } = await searchCatalogues(
    PRECEDENCE.map((id) => catalogues[id]),
    query,
    signal,
  );
  const ids = matches.flatMap(({ externalIds }) => externalIds);
  const entries = ids.length > 0 ? await library.findEntriesByExternalId(ids) : [];
  const held = new Map(
    entries.flatMap((entry) =>
      entry ? entry.title.externalIds.map((id) => [externalIdKey(id), entry] as const) : [],
    ),
  );
  return {
    matches: matches.map((match) => {
      const entry = match.externalIds.map((id) => held.get(externalIdKey(id))).find(Boolean);
      return {
        ...match,
        /** The library's own title, and null if it has none. */
        held: entry ? { titleId: entry.title.id, status: entry.stub?.status ?? null } : null,
      };
    }),
    failures,
  };
}
