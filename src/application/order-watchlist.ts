import { movesFor, type OrderWatchlist } from '#domain/order-watchlist.ts';
import type { Stub } from '#domain/stub.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';

/**
 * Puts titles of the watchlist in order, as one write, so that one undo puts all of it back.
 * A request names no version, because a move says nothing that could replace the owner's
 * words. The version of each stub still refuses a write that another one overtook.
 */
export function orderWatchlist(
  ports: WritePorts,
  input: OrderWatchlist,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'order_watchlist', input, sender };
  return answerRequest(ports, request, async ({ change }) => {
    const every = (code: 'not_on_watchlist' | 'too_many_to_move' | 'conflict') =>
      input.titleIds.map(() => ({ reply: refuse(code) }));
    const moves = movesFor(await ports.library.listWatchlist(), input);
    if (typeof moves === 'string') return every(moves);

    const titleIds = [...new Set([...input.titleIds, ...moves.keys()])];
    const stubs = new Map<string, Stub>();
    for (const entry of await ports.library.findEntries(titleIds)) {
      // Gone from the list since it was read.
      if (entry?.stub?.status !== 'want') return every('conflict');
      stubs.set(entry.title.id, entry.stub);
    }
    const changes = [...moves].map(([titleId, watchlistPosition]) => {
      const before = stubs.get(titleId) as Stub;
      // `updatedAt` stays: a move says nothing of the stub, and would stand in the way of undoing
      // what was said before it.
      const after = { ...before, watchlistPosition, version: before.version + 1 };
      stubs.set(titleId, after);
      return change('stub', before, after);
    });
    const write = changes.length > 0 ? { changes } : undefined;

    return input.titleIds.map((titleId) => {
      const record = stubs.get(titleId) as Stub;
      const outcome = moves.has(titleId) ? 'saved' : 'unchanged';
      return { reply: accept(outcome, [{ entity: 'stub', record }]), write };
    });
  });
}
