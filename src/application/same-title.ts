import { type ExternalId, externalIdKey } from '#domain/title.ts';
import { PRECEDENCE } from './credits.ts';
import { imdbIdsDisagree } from './imdb-disagreement.ts';
import type { CatalogueCandidate } from './ports/catalogue-provider.ts';

type Found<Record> = { record: Record; rank: number };
/** The records of one title, at most one from each catalogue, in the order of precedence. */
export type Group<Record> = [Found<Record>, ...Found<Record>[]];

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
export function grouped<Record extends CatalogueCandidate>(
  found: readonly Found<Record>[],
): Group<Record>[] {
  const groups: Group<Record>[] = [];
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
    groups.push(...waiting.map((each): Group<Record> => [each]));
  }
  return groups;
}

/** All the IDs, but a catalogue's own record has the last word on its ID there. */
export function mergedIds(records: readonly CatalogueCandidate[]): ExternalId[] {
  return records.reduce<ExternalId[]>((ids, record) => {
    const others = ids.filter(({ provider }) => provider !== record.source);
    const held = new Set(others.map(({ provider }) => provider));
    const added = record.externalIds.filter(
      ({ provider }) => provider === record.source || !held.has(provider),
    );
    return [...others, ...added];
  }, []);
}
