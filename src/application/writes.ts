import { type Change, changeSchema, recordIdOf } from '#domain/change.ts';
import type { LibraryRecord, Write, WriteResult } from './ports/library.ts';

/** A write that has passed `checkedWrites`, which is the only place that makes one. */
export type CheckedWrite = {
  changes: readonly [Change, ...Change[]];
  undoes: readonly string[];
};

/** Pairs the state before or after a change with its kind, or gives null if there is none. */
export function recordIn(change: Change, state: 'before' | 'after'): LibraryRecord | null {
  // TypeScript cannot follow that an entity and its record stay together.
  return change[state] && ({ entity: change.entity, record: change[state] } as LibraryRecord);
}

/** What no other record may have: its ID, a stub's title and a title's external IDs. */
export function claimsOf({ entity, record }: LibraryRecord): string[] {
  const claims = [`${entity} ${record.id}`];
  if (entity === 'stub') claims.push(`stub of ${record.titleId}`);
  if (entity === 'title') {
    claims.push(...record.externalIds.map((id) => JSON.stringify([id.provider, id.externalId])));
  }
  return claims;
}

function claimsOfWrite({ changes }: CheckedWrite): Set<string> {
  const records = changes.flatMap((change) => [
    recordIn(change, 'before'),
    recordIn(change, 'after'),
  ]);
  return new Set(records.flatMap((record) => (record ? claimsOf(record) : [])));
}

/** The titles that a write deletes, which nothing may still hang on. */
export function titlesDeletedBy({ changes }: CheckedWrite): string[] {
  return changes
    .filter(({ entity, after }) => entity === 'title' && after === null)
    .map(recordIdOf);
}

/** Refuses a write, with the present state of every record it is about. */
export function refusal(write: CheckedWrite, records: readonly LibraryRecord[]): WriteResult {
  const claims = claimsOfWrite(write);
  const deletedTitles = titlesDeletedBy(write);
  return {
    saved: false,
    current: records.filter(
      (item) =>
        claimsOf(item).some((claim) => claims.has(claim)) ||
        ('titleId' in item.record && deletedTitles.includes(item.record.titleId)),
    ),
  };
}

function checkVersions(changes: readonly Change[]): void {
  const stubIds = new Set<string>();
  for (const change of changes) {
    const { entity, before, after } = change;
    if (entity !== 'stub') continue;
    if (before && after && after.version !== before.version + 1) {
      throw new Error('A changed stub needs the next version number');
    }
    stubIds.add(recordIdOf(change));
  }
  for (const { entity, before, after } of changes) {
    if (entity !== 'viewing') continue;
    if ([before, after].some((viewing) => viewing && !stubIds.has(viewing.stubId))) {
      throw new Error('A viewing is written together with its stub');
    }
  }
}

/**
 * Checks what every caller must get right, so a mistake here is a bug and throws.
 * A viewing goes with its stub so that the stub's version guards its viewings too.
 * Two writes may not share a record, because each is judged by what was there before.
 */
export function checkedWrites(writes: readonly Write[]): CheckedWrite[] {
  const claimed = new Set<string>();
  const claim = (name: string) => {
    if (claimed.has(name)) throw new Error('Writes saved together must be to different records');
    claimed.add(name);
  };

  return writes.map(({ changes, undoes = [] }) => {
    const [first, ...others] = changes.map((change) => changeSchema.parse(change));
    if (!first) throw new Error('A write needs a change');
    const checked: CheckedWrite = { changes: [first, ...others], undoes };
    checkVersions(checked.changes);
    for (const name of claimsOfWrite(checked)) claim(name);
    for (const change of checked.changes) claim(`record ${recordIdOf(change)}`);
    for (const id of undoes) claim(`undoing ${id}`);
    return checked;
  });
}
