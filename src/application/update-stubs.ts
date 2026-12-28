import { isLatest, type Stub } from '#domain/stub.ts';
import type { UpdateStubs } from '#domain/update-stubs.ts';
import {
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { canonicalJson } from './canonical-json.ts';
import { planStubs, type StubDraft } from './plan-stubs.ts';

function change(
  { stub }: StubDraft,
  { status, rating, reaction, reasons, whereWatched, tags }: UpdateStubs['stubs'][number],
): StubDraft['stub'] {
  return {
    ...stub,
    ...(status !== undefined && { status }),
    ...(rating !== undefined && { rating }),
    ...(reaction !== undefined && { reaction }),
    ...(reasons !== undefined && { reasons: reasons ?? [] }),
    ...(whereWatched !== undefined && { whereWatched }),
    ...(tags !== undefined && { tags: tags ?? [] }),
  };
}

/** Whether a stub says something that the item would replace or clear. */
function replacesWords(stub: Stub, item: UpdateStubs['stubs'][number]): boolean {
  const isReplaced = (is: unknown, wanted: unknown) =>
    is !== null && wanted !== undefined && canonicalJson(is) !== canonicalJson(wanted);
  return (
    isReplaced(stub.rating, item.rating) ||
    isReplaced(stub.reaction, item.reaction) ||
    isReplaced(stub.whereWatched, item.whereWatched) ||
    (stub.reasons.length > 0 &&
      isReplaced(stub.reasons, item.reasons === null ? [] : item.reasons)) ||
    (stub.tags.length > 0 && isReplaced(stub.tags, item.tags === null ? [] : item.tags))
  );
}

/**
 * Changes what is said of stubs. A title without one gets one, if its status is given.
 *
 * The owner sees what they replace. An assistant may not have read it, so it has to say
 * which version it saw before it replaces any of the owner's words.
 */
export function updateStubs(
  ports: WritePorts,
  input: UpdateStubs,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'update_stubs', input, sender };
  return answerRequest(ports, request, (make) =>
    planStubs(ports.library, input.stubs, make, (item, draft) => {
      if (item.seen && !isLatest(item.seen, draft.entry.stub)) return { isStale: true };
      const { stub } = draft.entry;
      const isBlind = sender.actor === 'assistant' && !item.seen;
      if (isBlind && stub && replacesWords(stub, item)) return { isStale: true };
      if (!draft.hasStatus && item.status === undefined) return { reply: refuse('status_needed') };
      draft.stub = change(draft, item);
      draft.hasStatus = true;
      return {};
    }),
  );
}
