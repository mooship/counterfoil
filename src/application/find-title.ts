import type { CatalogueQuery, ProviderId } from '#domain/catalogue.ts';
import type { Status } from '#domain/status.ts';
import type { Stub } from '#domain/stub.ts';
import type { Title } from '#domain/title.ts';
import { findInCatalogues } from './find-in-catalogues.ts';
import type { Catalogues } from './ports/catalogue-provider.ts';
import type { Library } from './ports/library.ts';

/** As many titles as are read for names that only hold the words. */
const NAMES_LOOKED_AT = 20;

type Candidate = Pick<
  Title,
  'kind' | 'name' | 'originalName' | 'year' | 'endYear' | 'originalLanguage' | 'genres'
> & {
  /** Null if the library does not have it. */
  titleId: string | null;
  /** Not known from a catalogue search. */
  runtimeMinutes: number | null;
  /** Null if it has no stub. */
  status: Status | null;
  /** Where the catalogues have it. Empty for what the library was asked about. */
  records: { provider: ProviderId; externalId: string }[];
};

function held({ title, stub }: { title: Title; stub: Stub | null }): Candidate {
  const { id: titleId, kind, name, originalName, year, endYear } = title;
  const { originalLanguage, genres, runtimeMinutes } = title;
  return {
    ...{ titleId, kind, name, originalName, year, endYear },
    ...{ originalLanguage, genres, runtimeMinutes },
    status: stub?.status ?? null,
    records: [],
  };
}

/**
 * What could be meant by a name: what the library has, then what the catalogues have. The
 * library is asked for titles of exactly this name, and then for names that hold its words,
 * each with a stub or without one.
 */
export async function findTitle(
  {
    catalogues,
    library,
  }: {
    catalogues: Catalogues;
    library: Pick<Library, 'matchNames' | 'searchNames' | 'findEntriesByExternalId'>;
  },
  query: CatalogueQuery,
  signal: AbortSignal,
) {
  const { text, kind } = query;
  const [named = { entries: [], isCutShort: false }] = await library.matchNames([text]);
  const holding = await library.searchNames(query, NAMES_LOOKED_AT);
  const own = new Map(
    [...named.entries.filter(({ title }) => !kind || title.kind === kind), ...holding.entries]
      // A title that both found keeps the place that it had first.
      .map((entry) => [entry.title.id, entry] as const),
  );
  const { matches, failures } = await findInCatalogues({ catalogues, library }, query, signal);
  const others = matches
    .filter((match) => !match.held || !own.has(match.held.titleId))
    // Those that the library has go first. The sort keeps the order otherwise.
    .sort((one, other) => Number(!one.held) - Number(!other.held))
    .map((match): Candidate => {
      const { name, originalName, year, endYear, originalLanguage, genres, records } = match;
      return {
        ...{ kind: match.kind, name, originalName, year, endYear, originalLanguage, genres },
        titleId: match.held?.titleId ?? null,
        runtimeMinutes: null,
        status: match.held?.status ?? null,
        records,
      };
    });
  return {
    candidates: [...[...own.values()].map(held), ...others],
    /** The library may have more of this name than were looked at. */
    isCutShort: named.isCutShort || holding.isCutShort,
    failures,
  };
}
