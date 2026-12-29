import type { Actor, Change } from '#domain/change.ts';
import { type ItemReply, keptRepliesSchema, type RefusalCode } from '#domain/item-reply.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { canonicalJson } from './canonical-json.ts';
import type { Hash } from './ports/hash.ts';
import type { Library, SaveResult, Write, WriteResult } from './ports/library.ts';
import type { NewId } from './ports/new-id.ts';

/** Longer than a phone is likely to wait before it sends an offline change again. */
const KEY_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export type WritePorts = { library: Library; newId: NewId; now: () => Date; hash: Hash };

/** Who asks. With a key, asking again gives the first answer and writes nothing. */
export type Sender = {
  actor: Actor;
  /** Stays the same for one client, whatever it calls itself. Null for the owner's own app. */
  clientId: string | null;
  /** What the audit trail shows. Two clients may have the same. */
  clientName: string | null;
  key?: string | undefined;
  /** When its request began. What a deletion overtook is not written. */
  begunAt?: Date | undefined;
};

export type RequestResult =
  /** One reply for each item, in the same order. */
  | { ok: true; isRepeat: boolean; items: ItemReply[] }
  /** The key came with another request before. Nothing was written. */
  | { ok: false; code: 'key_reused' };

export type Accepted = Extract<ItemReply, { ok: true }>;
type Refused = Extract<ItemReply, { ok: false }>;

/** The reply to one item, which holds only if the write it relies on is made. */
export type PlannedItem = { reply: ItemReply; write?: Write | undefined };

export function refuse(
  code: RefusalCode,
  current: LibraryRecord[] = [],
  blockedBy: Refused['blockedBy'] = null,
): Refused {
  return { ok: false, code, current, blockedBy };
}

export function accept(
  outcome: Accepted['outcome'],
  records: LibraryRecord[],
  {
    filled = [],
    notSaved = [],
    removed = [],
    formerStatus = null,
  }: Partial<Pick<Accepted, 'filled' | 'notSaved' | 'removed' | 'formerStatus'>> = {},
): Accepted {
  const told = { records, removed, formerStatus, filled, notSaved };
  return { ok: true, outcome, ...told, writeId: null, wasUndone: false };
}

/** What a use case makes its records and changes from. The time is the same for all of them. */
export type Making = {
  at: Date;
  newId: NewId;
  change: <Entity extends Change['entity']>(
    entity: Entity,
    before: Extract<Change, { entity: Entity }>['before'],
    after: Extract<Change, { entity: Entity }>['after'],
  ) => Change;
};

/**
 * What to show of a write that lost a race. Each item of a batch has its own reply, so a
 * long title or all the viewings of a stub would be there 25 times. The caller named the
 * title, and the version of the stub covers its viewings. A title is shown only to an item
 * that is alone and about nothing else.
 */
function shownInConflict(current: readonly LibraryRecord[], isAlone: boolean): LibraryRecord[] {
  const others = current.filter(({ entity }) => entity !== 'viewing' && entity !== 'title');
  if (others.length > 0 || !isAlone) return others;
  return current.filter(({ entity }) => entity === 'title');
}

function settled(
  kept: readonly { reply: ItemReply; write: number | null }[],
  results: readonly WriteResult[],
  undone: readonly string[],
): ItemReply[] {
  return kept.map(({ reply, write }) => {
    const result = write === null ? undefined : results[write];
    if (!result) return reply;
    if (!result.saved)
      return refuse('conflict', shownInConflict(result.current, kept.length === 1));
    if (!reply.ok) return reply;
    return { ...reply, writeId: result.writeId, wasUndone: undone.includes(result.writeId) };
  });
}

function repeated(saved: Exclude<SaveResult, { outcome: 'done' }>): RequestResult {
  if (saved.outcome === 'key_reused') return { ok: false, code: 'key_reused' };
  const kept = keptRepliesSchema.parse(JSON.parse(saved.reply));
  return { ok: true, isRepeat: true, items: settled(kept, saved.results, saved.undone) };
}

/**
 * Answers a request to write, once for each key. `plan` reads what it needs and says
 * what to write.
 *
 * A write that loses a race is refused and never tried again on newer data: whoever
 * asked has not seen that data, and by then the key is used up in any case.
 */
export async function answerRequest(
  { library, newId, now, hash }: WritePorts,
  request: { operation: string; input: unknown; sender: Sender },
  plan: (make: Making) => Promise<PlannedItem[]>,
): Promise<RequestResult> {
  const { operation, input, sender } = request;
  const { actor, clientId, clientName, key, begunAt } = sender;
  const at = now();
  const identity = key !== undefined && {
    // Two clients may both count their requests from one.
    key: canonicalJson([actor, clientId, key]),
    requestHash: await hash(canonicalJson([operation, input])),
    createdAt: at,
  };
  const earlier = identity && (await library.findRepeat(identity));
  if (earlier) return repeated(earlier);

  const planned = await plan({
    at,
    newId,
    change: (entity, before, after) =>
      // TypeScript cannot follow that an entity and its record stay together.
      ({
        id: newId(),
        actor,
        clientId,
        clientName,
        operation,
        createdAt: at,
        entity,
        before,
        after,
      }) as Change,
  });
  const writes = [...new Set(planned.flatMap(({ write }) => write ?? []))];
  const kept = planned.map(({ reply, write }) => ({
    reply,
    write: write ? writes.indexOf(write) : null,
  }));
  const saved = await library.save(
    writes,
    identity
      ? {
          ...identity,
          expiresAt: new Date(at.getTime() + KEY_LIFETIME_MS),
          reply: JSON.stringify(kept),
        }
      : undefined,
    begunAt ?? at,
  );
  if (saved.outcome !== 'done') return repeated(saved);
  return { ok: true, isRepeat: false, items: settled(kept, saved.results, []) };
}
