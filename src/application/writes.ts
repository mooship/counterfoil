import { type Change, changeSchema, recordIdOf } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { type ExternalId, externalIdKey } from '#domain/title.ts';
import type { Write } from './ports/library.ts';
import type { NewId } from './ports/new-id.ts';

/** A write that has passed `checkedWrites`, which is the only place that makes one. */
export type CheckedWrite = {
  /** New for each save, so that it marks what this one did and no other. */
  writeId: string;
  changes: readonly [Change, ...Change[]];
  undoes: readonly string[];
  unlessReordered: Write['unlessReordered'];
};

/** Pairs the state before or after a change with its kind, or gives null if there is none. */
export function recordIn(change: Change, state: 'before' | 'after'): LibraryRecord | null {
  // TypeScript cannot follow that an entity and its record stay together.
  return change[state] && ({ entity: change.entity, record: change[state] } as LibraryRecord);
}

/** What a write takes for granted about records that it does not itself write. */
export type Expectations = {
  /** Titles that must exist, because a stub or suggestion is to hang on them. */
  existing: string[];
  /** Titles that nothing but this write's own records may hang on, as they are to go. */
  deleted: string[];
  /** Titles that have no viewings but this write's own, as those would no longer fit the kind. */
  otherKind: string[];
  /** Titles of new viewings, which have a season or not to suit the kind the title has. */
  viewed: { titleId: string; hasSeason: boolean }[];
  /** The records this write is to, which the rules above leave out. */
  own: string[];
};

export function expectationsOf({ changes }: Pick<CheckedWrite, 'changes'>): Expectations {
  const found: Expectations = {
    existing: [],
    deleted: [],
    otherKind: [],
    viewed: [],
    own: changes.map(recordIdOf),
  };
  const written = new Set<string>();
  const titleOfStub = new Map<string, string>();
  for (const { entity, before, after } of changes) {
    if (entity === 'title' && after) written.add(after.id);
    if (entity === 'title' && before && !after) found.deleted.push(before.id);
    if (entity === 'title' && before && after && before.kind !== after.kind) {
      found.otherKind.push(after.id);
    }
    if (entity === 'stub' && after) titleOfStub.set(after.id, after.titleId);
    if ((entity === 'stub' || entity === 'suggestion') && after) found.existing.push(after.titleId);
  }
  for (const { entity, after } of changes) {
    const titleId = entity === 'viewing' && after ? titleOfStub.get(after.stubId) : undefined;
    if (entity === 'viewing' && after && titleId !== undefined) {
      found.viewed.push({ titleId, hasSeason: after.seasonNumber !== null });
    }
  }
  // What this write makes of a title is its own affair, and a mistake there is a bug.
  found.existing = found.existing.filter((titleId) => !written.has(titleId));
  found.viewed = found.viewed.filter(({ titleId }) => !written.has(titleId));
  return found;
}

/** Where to look for the records that a refused write is about. */
export type Contested = {
  ids: string[];
  /** Titles whose stub is in question. */
  stubsOf: string[];
  /** Titles with a stub or suggestions in question. */
  hangingOn: string[];
  externalIds: ExternalId[];
};

export function contestedBy(write: Pick<CheckedWrite, 'changes'>): Contested {
  const { deleted, otherKind, viewed, own } = expectationsOf(write);
  const stubsOf = [...otherKind];
  const externalIds: ExternalId[] = [];
  for (const { entity, after } of write.changes) {
    if (entity === 'stub' && after) stubsOf.push(after.titleId);
    if (entity === 'title' && after) externalIds.push(...after.externalIds);
  }
  const titleIds = viewed.map(({ titleId }) => titleId);
  return { ids: [...own, ...titleIds], stubsOf, hangingOn: deleted, externalIds };
}

function isContested(contested: Contested, { entity, record }: LibraryRecord): boolean {
  if (contested.ids.includes(record.id)) return true;
  if (entity === 'title') {
    const wanted = new Set(contested.externalIds.map(externalIdKey));
    return record.externalIds.some((id) => wanted.has(externalIdKey(id)));
  }
  if (entity !== 'stub' && entity !== 'suggestion') return false;
  return (
    contested.hangingOn.includes(record.titleId) ||
    (entity === 'stub' && contested.stubsOf.includes(record.titleId))
  );
}

/** Those of the records that are contested, oldest first. */
export function currentOf(
  contested: Contested,
  records: readonly LibraryRecord[],
): LibraryRecord[] {
  return records
    .filter((record) => isContested(contested, record))
    .sort((one, other) => (one.record.id < other.record.id ? -1 : 1));
}

/** What only one record may have: a stub its title, and a title its external IDs. */
export function claimsOf({ entity, record }: LibraryRecord): string[] {
  if (entity === 'stub') return [`stub of ${record.titleId}`];
  return entity === 'title' ? record.externalIds.map(externalIdKey) : [];
}

/** Whether the first write takes away what the second relies on, such as its title. */
function upsets(first: Expectations, second: Expectations): boolean {
  return (
    first.deleted.some((titleId) => second.existing.includes(titleId)) ||
    second.viewed.some(({ titleId }) => first.otherKind.includes(titleId))
  );
}

/**
 * The writes that claim what an earlier write in the same save claims, or that claim
 * it twice themselves, or that cannot be made along with an earlier one. Each is judged
 * by what was there before, so the database would accept them one by one and then fail
 * on them all. It is only asked about those that are left.
 */
export function clashing(writes: readonly CheckedWrite[]): Set<CheckedWrite> {
  const claimed = new Set<string>();
  const earlier: Expectations[] = [];
  return new Set(
    writes.filter((write) => {
      const expected = expectationsOf(write);
      const claims = write.changes.flatMap((change) => {
        const after = recordIn(change, 'after');
        return after ? claimsOf(after) : [];
      });
      const clashes =
        new Set(claims).size < claims.length ||
        claims.some((claim) => claimed.has(claim)) ||
        earlier.some((other) => upsets(other, expected) || upsets(expected, other));
      for (const claim of claims) claimed.add(claim);
      earlier.push(expected);
      return clashes;
    }),
  );
}

/** A mistake in the code that calls `save`, whose message says nothing of what was to be saved. */
export class WriteMistake extends Error {}

function checkStubs(changes: readonly Change[]): void {
  const stubIds = new Set<string>();
  for (const change of changes) {
    const { entity, before, after } = change;
    if (entity !== 'stub') continue;
    if (before && after && after.version !== before.version + 1) {
      throw new WriteMistake('A changed stub needs the next version number');
    }
    if (before && after && after.titleId !== before.titleId) {
      throw new WriteMistake('A stub stays with its title');
    }
    stubIds.add(recordIdOf(change));
  }
  for (const { entity, before, after } of changes) {
    if (entity !== 'viewing') continue;
    if ([before, after].some((viewing) => viewing && !stubIds.has(viewing.stubId))) {
      throw new WriteMistake('A viewing is written together with its stub');
    }
  }
}

/**
 * Checks what every caller must get right, so a mistake here is a bug and throws.
 * A viewing goes with its stub so that the stub's version guards its viewings too.
 * Two writes may not share a record, because each is judged by what was there before.
 */
export function checkedWrites(writes: readonly Write[], newId: NewId): CheckedWrite[] {
  const used = new Set<string>();
  const use = (name: string) => {
    if (used.has(name))
      throw new WriteMistake('Writes saved together must be to different records');
    used.add(name);
  };

  return writes.map(({ changes, undoes = [], unlessReordered }) => {
    const [first, ...others] = changes.map((change) => changeSchema.parse(change));
    if (!first) throw new WriteMistake('A write needs a change');
    checkStubs([first, ...others]);
    for (const change of [first, ...others]) {
      use(`record ${recordIdOf(change)}`);
      use(`change ${change.id}`);
    }
    for (const id of undoes) use(`undoing ${id}`);
    return { writeId: newId(), changes: [first, ...others], undoes, unlessReordered };
  });
}
