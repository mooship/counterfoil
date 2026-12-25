import { isLatest } from '#domain/stub.ts';
import type { UpdateStubs } from '#domain/update-stubs.ts';
import {
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { planStubs, type StubDraft } from './plan-stubs.ts';

function change(
  { stub }: StubDraft,
  { status, rating, reaction, whereWatched, tags }: UpdateStubs['stubs'][number],
): StubDraft['stub'] {
  return {
    ...stub,
    ...(status !== undefined && { status }),
    ...(rating !== undefined && { rating }),
    ...(reaction !== undefined && { reaction }),
    ...(whereWatched !== undefined && { whereWatched }),
    ...(tags !== undefined && { tags: tags ?? [] }),
  };
}

/** Changes what is said of stubs. A title without one gets one, if its status is given. */
export function updateStubs(
  ports: WritePorts,
  input: UpdateStubs,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'update_stubs', input, sender };
  return answerRequest(ports, request, (make) =>
    planStubs(ports.library, input.stubs, make, (item, draft) => {
      if (item.seen !== undefined && !isLatest(item.seen, draft.entry.stub))
        return { isStale: true };
      if (!draft.hasStatus && item.status === undefined) return { reply: refuse('status_needed') };
      draft.stub = change(draft, item);
      draft.hasStatus = true;
      return {};
    }),
  );
}
