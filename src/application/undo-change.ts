import { type Change, recordIdOf } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { isReorder } from '#domain/order-watchlist.ts';
import { MAX_PAGE_SIZE } from '#domain/page.ts';
import type { Stub } from '#domain/stub.ts';
import type { Undo } from '#domain/undo-change.ts';
import { seasonFitsKind } from '#domain/viewing.ts';
import { activeRules } from './active-rules.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { canonicalJson } from './canonical-json.ts';
import type { ChangeLog, RecordedChange, Reorder } from './ports/change-log.ts';
import type { LibraryEntry } from './ports/library.ts';
import type { Taste } from './ports/taste.ts';
import { recordIn } from './writes.ts';

export type UndoPorts = WritePorts & {
  changeLog: ChangeLog;
  taste: Pick<Taste, 'findTasteRule' | 'listTasteRules'>;
};

/** A record that stands in the way, or the ID of one that is needed and has gone. */
type Obstacle = { id: string; now: LibraryRecord | null };

/** Enough to see what is meant. A title may have hundreds of viewings. */
const MAX_SHOWN = 10;

/** The first few records, with any viewings after the rest. */
function someOf(records: readonly LibraryRecord[]): LibraryRecord[] {
  const isViewing = ({ entity }: LibraryRecord) => entity === 'viewing';
  return [...records.filter((record) => !isViewing(record)), ...records.filter(isViewing)].slice(
    0,
    MAX_SHOWN,
  );
}

/**
 * Whether a change gave a stub that stayed in the library another place on the watchlist, which
 * joining or leaving the list does too. Only then does that place count.
 * Otherwise the place is not what the change was about, and it may have been moved since, or
 * have been numbered after the change was recorded.
 */
function isMove({ entity, before, after }: Change): boolean {
  if (entity !== 'stub' || !before || !after) return false;
  return before.watchlistPosition !== after.watchlistPosition;
}

/**
 * The version of a stub only counts its writes, so an undone write leaves it higher. The season
 * that a rating came after is worked out, and a change that older code recorded has none.
 */
function isSame(
  one: LibraryRecord['record'] | null,
  other: LibraryRecord['record'] | null,
  withPlace: boolean,
) {
  const content = (record: typeof one) => {
    const worked = { version: null, ratedAfterSeason: null };
    const place = withPlace ? {} : { watchlistPosition: null };
    return canonicalJson(record && { ...record, ...worked, ...place });
  };
  return content(one) === content(other);
}

function titleIdOf(change: Change): string[] {
  const record = change.before ?? change.after;
  if (change.entity === 'title') return [recordIdOf(change)];
  return record && 'titleId' in record ? [record.titleId] : [];
}

function recordsOf({ title, stub, viewings, suggestions }: LibraryEntry): LibraryRecord[] {
  return [
    { entity: 'title', record: title },
    ...(stub ? [{ entity: 'stub', record: stub } as const] : []),
    ...viewings.map((record) => ({ entity: 'viewing', record }) as const),
    ...suggestions.map((record) => ({ entity: 'suggestion', record }) as const),
  ];
}

/** Records that would be left without what they hang on, or that no longer fit it. */
function dependents(change: Change, entry: LibraryEntry): LibraryRecord[] {
  const { title, stub } = entry;
  const all = recordsOf(entry);
  const { entity, before, after } = change;
  if (entity === 'title' && after?.id === title.id) {
    // A title goes with all it has, and a kind with the viewings that suit it.
    if (!before) return all;
    return before.kind === after.kind ? [] : all.filter((other) => other.entity === 'viewing');
  }
  if (entity === 'stub' && (before ?? after)?.titleId === title.id) {
    // A title has one stub, so one that was deleted cannot come back beside another.
    if (!after) return all.filter((other) => other.entity === 'stub');
    return before ? [] : all.filter((other) => other.entity === 'viewing');
  }
  if (entity === 'suggestion' && before?.outcome === 'open' && before.titleId === title.id) {
    // A title has one open suggestion, so an older one is not reopened beside it.
    return all.filter((other) => other.entity === 'suggestion' && other.record.outcome === 'open');
  }
  if (entity === 'viewing' && before && before.stubId === stub?.id) {
    return seasonFitsKind(title.kind, before.seasonNumber)
      ? []
      : all.filter((other) => other.entity === 'title');
  }
  return [];
}

function obstaclesTo(
  changes: readonly Change[],
  entries: readonly LibraryEntry[],
  current: ReadonlyMap<string, LibraryRecord>,
): Obstacle[] {
  const own = new Set(changes.map(recordIdOf));
  const changed = changes
    .map((change) => ({ change, id: recordIdOf(change) }))
    .filter(({ change, id }) => {
      return !isSame(change.after, current.get(id)?.record ?? null, isMove(change));
    })
    .map(({ id }) => id);
  const missingTitles = changes.flatMap(titleIdOf).filter((id) => !current.has(id));
  const inTheWay = entries
    .flatMap((entry) => changes.flatMap((change) => dependents(change, entry)))
    .map(({ record }) => record.id);
  const others = [...missingTitles, ...inTheWay].filter((id) => !own.has(id));
  return [...new Set([...changed, ...others])].map((id) => ({ id, now: current.get(id) ?? null }));
}

/**
 * The change that made the record what it is now, of those made after the write to be undone.
 * An older one is never named, so the names lead to newer and newer changes and cannot go round.
 * If later ones were undone, the undo left the same record, so the oldest that did is the one to
 * undo next.
 */
async function changeBehind(
  { id, now }: Obstacle,
  changeLog: ChangeLog,
  after: string,
): Promise<{ changeId: string; operation: string } | null> {
  const { items } = await changeLog.listChanges({ recordId: id }, { limit: MAX_PAGE_SIZE });
  const open = items.filter((change) => change.id > after && change.undoneAt === null);
  const record = now?.record ?? null;
  // The one that left the record in this very place, and failing that one that did not move it.
  const found =
    open.findLast((change) => isSame(change.after, record, true)) ??
    open.findLast((change) => !isMove(change) && isSame(change.after, record, false));
  return found ? { changeId: found.id, operation: found.operation } : null;
}

/**
 * The newest change of order made after `after` that still stands, and what a write must find
 * unchanged to rely on there being no other. An undo cancels what it undid, so of a change and
 * the undos of it and of them, the last stands only if they are odd in number.
 */
async function newerOrder(after: string, changeLog: ChangeLog) {
  const rows = await changeLog.listReordersAfter(after);
  /** How long each run of undos is, by the time at which its last one was undone. */
  const runs = new Map<number, number>();
  let standing: Reorder | undefined;
  for (const row of rows) {
    const isUndo = row.operation === 'undo_change';
    const length = 1 + (isUndo ? (runs.get(row.createdAt.getTime()) ?? 0) : 0);
    if (row.undoneAt) runs.set(row.undoneAt.getTime(), length);
    else if (length % 2 === 1) standing = row;
  }
  const known = rows.filter(({ undoneAt }) => !undoneAt).map(({ id }) => id);
  return { standing, unlessReordered: { after, known } };
}

/** How many taste rules these changes would make active. */
function activatedBy(changes: readonly Change[]): number {
  return changes.filter(
    (change) => change.entity === 'taste_rule' && change.after?.active && !change.before?.active,
  ).length;
}

/** A stub as it was, but in the place it has now, unless it is the place that is undone. */
function restored(change: Change, before: Stub, now: Stub): Stub {
  const kept = before.status === 'want' ? now.watchlistPosition : null;
  const watchlistPosition = isMove(change) ? before.watchlistPosition : kept;
  return { ...before, watchlistPosition, version: now.version + 1 };
}

/** The change that puts back what the given one changed, from the record as it is now. */
function reversalOf(change: Change, now: LibraryRecord | null) {
  const after =
    change.entity === 'stub' && change.before && now?.entity === 'stub'
      ? restored(change, change.before, now.record)
      : change.before;
  return { before: now?.record ?? null, after };
}

/** Every change of the write that is to be undone. */
async function changesOf(input: Undo, changeLog: ChangeLog): Promise<RecordedChange[]> {
  if ('writeId' in input) return changeLog.findWrite(input.writeId);
  const found = await changeLog.findChange(input.changeId);
  if (!found) return [];
  // A change from before write IDs stands alone.
  return found.writeId === null ? [found] : changeLog.findWrite(found.writeId);
}

/**
 * Puts back what one write changed, all of it or nothing. It refuses if a record is no
 * longer as that write left it, or if something newer hangs on what would go. An undo is
 * a write like any other, so it can be undone too.
 */
export function undoChange(ports: UndoPorts, input: Undo, sender: Sender): Promise<RequestResult> {
  const { changeLog } = ports;
  const request = { operation: 'undo_change', input, sender };
  return answerRequest(ports, request, async (make) => {
    const changes = await changesOf(input, changeLog);
    const found =
      'changeId' in input ? changes.find(({ id }) => id === input.changeId) : changes[0];
    if (!found) return [{ reply: refuse('change_not_found') }];
    // The changes of a write are in the order they were made.
    const last = changes.at(-1)?.id ?? found.id;

    const titleIds = [...new Set(changes.flatMap(titleIdOf))];
    const entries = (await ports.library.findEntries(titleIds)).flatMap((entry) => entry ?? []);
    const ruleIds = changes.filter(({ entity }) => entity === 'taste_rule').map(recordIdOf);
    const rules = await Promise.all(ruleIds.map((id) => ports.taste.findTasteRule(id)));
    const current = new Map(
      [
        ...entries.flatMap(recordsOf),
        ...rules.flatMap((record) => (record ? [{ entity: 'taste_rule', record } as const] : [])),
      ].map((each) => [each.record.id, each]),
    );

    if (found.undoneAt) {
      const id = recordIdOf(found);
      const now = current.get(id) ?? null;
      const isBack = isSame(found.after, now?.record ?? null, isMove(found));
      const blockedBy = isBack ? await changeBehind({ id, now }, changeLog, last) : null;
      return [{ reply: refuse('already_undone', now ? [now] : [], blockedBy) }];
    }

    // A change of order is worked out from the order before it, so the newest goes first.
    const order = changes.some(isReorder) ? await newerOrder(last, changeLog) : undefined;
    if (order?.standing) {
      const { id: changeId, operation } = order.standing;
      return [{ reply: refuse('newer_change', [], { changeId, operation }) }];
    }

    const obstacles = obstaclesTo(changes, entries, current);
    const [first] = obstacles;
    if (first) {
      const records = obstacles.flatMap(({ now }) => now ?? []);
      const blockedBy = await changeBehind(first, changeLog, last);
      return [{ reply: refuse('newer_change', someOf(records), blockedBy) }];
    }

    // Parents were written before their children, or after them if they were deleted.
    const reversed = changes.toReversed().map((change): Change => {
      const { before, after } = reversalOf(change, current.get(recordIdOf(change)) ?? null);
      return { ...make.change(change.entity, null, null), before, after } as Change;
    });
    const activated = activatedBy(reversed);
    if (activated > 0 && !(await activeRules(ports.taste)).hasRoomFor(activated)) {
      return [{ reply: refuse('too_many_rules') }];
    }
    const records = reversed.flatMap((change) => recordIn(change, 'after') ?? []);
    const removed = reversed.flatMap((change) =>
      change.after === null ? (recordIn(change, 'before') ?? []) : [],
    );
    const undoes = changes.map(({ id }) => id);
    return [
      {
        reply: accept('saved', someOf(records), { removed: someOf(removed) }),
        write: { changes: reversed, undoes, unlessReordered: order?.unlessReordered },
      },
    ];
  });
}
