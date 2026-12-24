import { type Change, recordIdOf } from '#domain/change.ts';
import type { LibraryRecord, SaveResult, StoredResponse, Write } from '../ports/library.ts';
import type { NewId } from '../ports/new-id.ts';
import {
  type CheckedWrite,
  checkedWrites,
  claimsOf,
  recordIn,
  refusal,
  titlesDeletedBy,
} from '../writes.ts';
import { checkRelations, type InMemoryState } from './state.ts';

function isUnchanged(change: Change, now: LibraryRecord | undefined): boolean {
  if (change.entity === 'stub' && now?.entity === 'stub') {
    return change.before?.version === now.record.version;
  }
  return JSON.stringify(change.before) === JSON.stringify(now?.record ?? null);
}

function isTaken(change: Change, others: Iterable<LibraryRecord>): boolean {
  const after = recordIn(change, 'after');
  if (!after) return false;
  const claims = claimsOf(after);
  return [...others].some(
    (other) =>
      other.record.id !== after.record.id &&
      claimsOf(other).some((claim) => claims.includes(claim)),
  );
}

function wouldOrphan(write: CheckedWrite, others: Iterable<LibraryRecord>): boolean {
  const deletedTitles = titlesDeletedBy(write);
  const ownIds = write.changes.map(recordIdOf);
  return [...others].some(
    ({ record }) =>
      'titleId' in record && deletedTitles.includes(record.titleId) && !ownIds.includes(record.id),
  );
}

function isRefused(write: CheckedWrite, { records, changes }: InMemoryState): boolean {
  return (
    write.changes.some(
      (change) =>
        !isUnchanged(change, records.get(recordIdOf(change))) || isTaken(change, records.values()),
    ) ||
    wouldOrphan(write, records.values()) ||
    write.undoes.some((id) => changes.find((change) => change.id === id)?.undoneAt !== null)
  );
}

function applied(
  state: InMemoryState,
  { changes, undoes }: CheckedWrite,
  writeId: string,
): InMemoryState {
  const records = new Map(state.records);
  for (const change of changes) {
    const after = recordIn(change, 'after');
    if (after) records.set(after.record.id, after);
    else records.delete(recordIdOf(change));
  }
  const undoneAt = changes[0].createdAt;
  return {
    ...state,
    records,
    changes: [
      ...state.changes.map((change) =>
        undoes.includes(change.id) ? { ...change, undoneAt } : change,
      ),
      ...changes.map((change) => ({ ...change, undoneAt: null, writeId })),
    ],
  };
}

/** The state after saving, or the same state if nothing was written. Throws before changing any. */
export function save(
  state: InMemoryState,
  newId: NewId,
  unchecked: readonly Write[],
  response?: StoredResponse,
): { state: InMemoryState; result: SaveResult } {
  const writes = checkedWrites(unchecked);
  const stored = response && state.responses.get(response.key);
  if (stored && stored.expiresAt > response.createdAt) {
    return { state, result: { outcome: 'answered_before', stored } };
  }

  const refused = new Set(writes.filter((write) => isRefused(write, state)));
  let next = state;
  for (const write of writes) if (!refused.has(write)) next = applied(next, write, newId());
  checkRelations(next);
  if (response && refused.size === 0) {
    const asStored = { ...response, response: JSON.parse(JSON.stringify(response.response)) };
    next = { ...next, responses: new Map(next.responses).set(response.key, asStored) };
  }

  const records = [...next.records.values()];
  const results = writes.map((write) =>
    refused.has(write) ? refusal(write, records) : ({ saved: true } as const),
  );
  return { state: next, result: { outcome: 'done', results } };
}
