import { type Change, recordIdOf } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { isReorder } from '#domain/order-watchlist.ts';
import type { KeyedRequest, Library, SaveResult, Write } from '../ports/library.ts';
import type { NewId } from '../ports/new-id.ts';
import {
  type CheckedWrite,
  checkedWrites,
  claimsOf,
  clashing,
  contestedBy,
  currentOf,
  expectationsOf,
  recordIn,
} from '../writes.ts';
import { type Answer, checkRelations, type InMemoryState, recordsOf } from './state.ts';

function isUnchanged(change: Change, now: LibraryRecord | undefined): boolean {
  if (change.entity === 'stub' && now?.entity === 'stub') {
    return change.before?.version === now.record.version;
  }
  return JSON.stringify(change.before) === JSON.stringify(now?.record ?? null);
}

function isTaken(change: Change, { records }: InMemoryState): boolean {
  const after = recordIn(change, 'after');
  if (!after) return false;
  const claims = claimsOf(after);
  return [...records.values()].some(
    (other) =>
      other.record.id !== after.record.id &&
      claimsOf(other).some((claim) => claims.includes(claim)),
  );
}

function meetsExpectations(write: CheckedWrite, state: InMemoryState): boolean {
  const { existing, deleted, otherKind, viewed, own } = expectationsOf(write);
  const titles = new Map(recordsOf(state, 'title').map((title) => [title.id, title]));
  const stubs = recordsOf(state, 'stub');
  const hanging = [...stubs, ...recordsOf(state, 'suggestion')];
  const titleOfStub = new Map(stubs.map(({ id, titleId }) => [id, titleId]));
  return (
    existing.every((titleId) => titles.has(titleId)) &&
    !hanging.some(({ id, titleId }) => deleted.includes(titleId) && !own.includes(id)) &&
    !recordsOf(state, 'viewing').some(
      ({ id, stubId }) => otherKind.includes(titleOfStub.get(stubId) ?? '') && !own.includes(id),
    ) &&
    viewed.every(({ titleId, hasSeason }) => (titles.get(titleId)?.kind === 'series') === hasSeason)
  );
}

function isRefused(write: CheckedWrite, state: InMemoryState): boolean {
  const recorded = new Map(state.changes.map((change) => [change.id, change]));
  return (
    write.changes.some(
      (change) =>
        recorded.has(change.id) ||
        !isUnchanged(change, state.records.get(recordIdOf(change))) ||
        isTaken(change, state),
    ) ||
    !meetsExpectations(write, state) ||
    isOvertaken(write, state) ||
    write.undoes.some((id) => recorded.get(id)?.undoneAt !== null)
  );
}

function isOvertaken({ unlessReordered }: CheckedWrite, state: InMemoryState): boolean {
  if (!unlessReordered) return false;
  const { after, known } = unlessReordered;
  return state.changes.some(
    (change) =>
      change.id > after && !change.undoneAt && !known.includes(change.id) && isReorder(change),
  );
}

function applied(state: InMemoryState, { writeId, changes, undoes }: CheckedWrite): InMemoryState {
  const records = new Map(state.records);
  const seasons = new Map(state.seasons);
  for (const change of changes) {
    const after = recordIn(change, 'after');
    if (after) records.set(after.record.id, after);
    else {
      records.delete(recordIdOf(change));
      seasons.delete(recordIdOf(change));
    }
  }
  const undoneAt = changes[0].createdAt;
  return {
    ...state,
    records,
    seasons,
    changes: [
      ...state.changes.map((change) =>
        undoes.includes(change.id) ? { ...change, undoneAt } : change,
      ),
      ...changes.map((change) => ({ ...change, undoneAt: null, writeId })),
    ],
  };
}

function resultsOf(state: InMemoryState, answers: readonly Answer[]) {
  const made = new Set(state.changes.map(({ writeId }) => writeId));
  return answers.map(({ writeId, contested }) =>
    made.has(writeId)
      ? ({ saved: true, writeId } as const)
      : ({ saved: false, current: currentOf(contested, [...state.records.values()]) } as const),
  );
}

/** What happened when this request was first sent, unless it is new or its key has expired. */
export function findRepeat(
  state: InMemoryState,
  { key, requestHash, createdAt }: Parameters<Library['findRepeat']>[0],
): Awaited<ReturnType<Library['findRepeat']>> {
  const first = state.requests.get(key);
  if (!first || first.request.expiresAt <= createdAt) return null;
  if (first.request.requestHash !== requestHash) return { outcome: 'key_reused' };
  const undone = first.answers
    .map(({ writeId }) => writeId)
    .filter((id) => state.changes.some(({ writeId, undoneAt }) => writeId === id && undoneAt));
  const { reply } = first.request;
  return { outcome: 'repeated', results: resultsOf(state, first.answers), reply, undone };
}

/** The state after saving. Throws before changing any. */
export function save(
  state: InMemoryState,
  newId: NewId,
  unchecked: readonly Write[],
  request?: KeyedRequest,
): { state: InMemoryState; result: SaveResult } {
  const writes = checkedWrites(unchecked, newId);
  const repeat = request && findRepeat(state, request);
  if (repeat) return { state, result: repeat };

  const clashes = clashing(writes);
  const admitted = writes.filter((write) => !clashes.has(write) && !isRefused(write, state));
  const answers = writes.map((write) => ({
    writeId: write.writeId,
    contested: contestedBy(write),
  }));
  let next = admitted.reduce(applied, state);
  checkRelations(next);
  if (request) {
    next = { ...next, requests: new Map(next.requests).set(request.key, { request, answers }) };
  }
  return { state: next, result: { outcome: 'done', results: resultsOf(next, answers) } };
}
