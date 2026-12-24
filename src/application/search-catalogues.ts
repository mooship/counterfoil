import type { ProviderId } from '#domain/catalogue.ts';
import { type ExternalId, externalIdKey } from '#domain/title.ts';
import { askCatalogue } from './ask-catalogue.ts';
import { type Credit, combinedSource, creditsOf, PRECEDENCE } from './credits.ts';
import { imdbIdsDisagree } from './imdb-disagreement.ts';
import type {
  CatalogueCandidate,
  CatalogueFailureReason,
  CatalogueProvider,
} from './ports/catalogue-provider.ts';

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

type Found = { record: CatalogueCandidate; rank: number };
/** The records of one title, at most one from each catalogue, in the order of precedence. */
type Group = [Found, ...Found[]];

/** Whether two records share an ID, or only one that names either record's own catalogue. */
function sharesId(one: CatalogueCandidate, other: CatalogueCandidate, onlyTheirOwn: boolean) {
  const theirs = new Set(other.externalIds.map(externalIdKey));
  return one.externalIds.some(
    (id) =>
      theirs.has(externalIdKey(id)) &&
      (!onlyTheirOwn || id.provider === one.source || id.provider === other.source),
  );
}

/**
 * Records are one title only if they are of one kind and share an external ID, never
 * because their names agree, and never if their IMDb IDs disagree. A record that holds
 * the other's own ID is joined first, and only then one that shares a third, such as
 * IMDb's.
 */
function grouped(found: readonly Found[]): Group[] {
  const groups: Group[] = [];
  for (const provider of PRECEDENCE) {
    let waiting = found.filter(({ record }) => record.source === provider);
    for (const onlyTheirOwn of [true, false]) {
      waiting = waiting.filter((each) => {
        const group = groups.find(
          (members) =>
            members[0].record.kind === each.record.kind &&
            !members.some(
              ({ record }) =>
                record.source === provider ||
                imdbIdsDisagree(record.externalIds, each.record.externalIds),
            ) &&
            members.some(({ record }) => sharesId(record, each.record, onlyTheirOwn)),
        );
        group?.push(each);
        return !group;
      });
    }
    groups.push(...waiting.map((each): Group => [each]));
  }
  return groups;
}

/** All the IDs, but a catalogue's own record has the last word on its ID there. */
function mergedIds(records: readonly CatalogueCandidate[]): ExternalId[] {
  return records.reduce<ExternalId[]>((ids, record) => {
    const others = ids.filter(({ provider }) => provider !== record.source);
    const held = new Set(others.map(({ provider }) => provider));
    const added = record.externalIds.filter(
      ({ provider }) => provider === record.source || !held.has(provider),
    );
    return [...others, ...added];
  }, []);
}

/** Each fact from the first catalogue, by precedence, that knows it. */
function matchOf(group: Group): CatalogueMatch {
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
  const best = (group: Group) => Math.min(...group.map(({ rank }) => rank));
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
