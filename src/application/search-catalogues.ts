import type { ProviderId } from '#domain/catalogue.ts';
import { askCatalogue } from './ask-catalogue.ts';
import { type Credit, combinedSource, creditsOf } from './credits.ts';
import type {
  CatalogueCandidate,
  CatalogueFailureReason,
  CatalogueProvider,
} from './ports/catalogue-provider.ts';
import { type Group, grouped, mergedIds } from './same-title.ts';

/** One film or series, as one catalogue or several know it. */
type CatalogueMatch = Omit<CatalogueCandidate, 'externalId' | 'source' | 'sourceLicence'> & {
  /** Its ID at each catalogue that returned it. */
  records: { provider: ProviderId; externalId: string }[];
  source: string;
  sourceLicence: string;
  credits: Credit[];
};

type CatalogueSearch = {
  matches: CatalogueMatch[];
  /** The catalogues that could not answer. */
  failures: { provider: ProviderId; reason: CatalogueFailureReason }[];
};

/** Each fact from the first catalogue, by precedence, that knows it. */
function matchOf(group: Group<CatalogueCandidate>): CatalogueMatch {
  const records = group.map(({ record }) => record);
  const [{ record: first }] = group;
  const firstKnown = <Value>(read: (record: CatalogueCandidate) => Value | null) =>
    records.map(read).find((value) => value !== null) ?? null;
  const externalIds = mergedIds(records);
  const named = combinedSource(records.map(({ source }) => source));
  return {
    kind: first.kind,
    name: first.name,
    originalName: first.originalName,
    year: firstKnown(({ year }) => year),
    endYear: firstKnown(({ endYear }) => endYear),
    originalLanguage: firstKnown(({ originalLanguage }) => originalLanguage),
    genres: records.find(({ genres }) => genres.length)?.genres ?? [],
    externalIds,
    records: records.map(({ source, externalId }) => ({ provider: source, externalId })),
    ...named,
    credits: creditsOf({ source: named.source, externalIds }),
  };
}

/**
 * Asks every catalogue at once. One that fails is named, and takes nothing from what
 * the others found. Each catalogue's best matches stay near the top.
 */
export async function searchCatalogues(
  providers: readonly CatalogueProvider[],
  query: Parameters<CatalogueProvider['search']>[0],
  signal: AbortSignal,
): Promise<CatalogueSearch> {
  const answers = await Promise.all(
    providers.map((provider) => askCatalogue(() => provider.search(query, signal))),
  );
  const found = answers.flatMap((answer) =>
    answer.ok ? answer.value.map((record, rank) => ({ record, rank })) : [],
  );
  const best = (group: Group<CatalogueCandidate>) => Math.min(...group.map(({ rank }) => rank));
  return {
    // The sort is stable, so that of two with one rank the earlier catalogue's comes first.
    matches: grouped(found)
      .sort((one, other) => best(one) - best(other))
      .map(matchOf),
    failures: answers.flatMap((answer) =>
      answer.ok ? [] : [{ provider: answer.provider, reason: answer.reason }],
    ),
  };
}
