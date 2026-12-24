import type { DeleteViewing } from '#domain/delete-viewing.ts';
import { isLatest } from '#domain/stub.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';

/**
 * Removes a viewing logged by mistake. The status and overall rating stay, because by
 * now they may be the owner's own. Undoing the change that logged it takes back those too.
 */
export function deleteViewing(
  ports: WritePorts,
  input: DeleteViewing,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'delete_viewing', input, sender };
  return answerRequest(ports, request, async ({ at, change }) => {
    const { viewingId, seen } = input;
    const entry = await ports.library.findEntryOfViewing(viewingId);
    const viewing = entry?.viewings.find(({ id }) => id === viewingId);
    if (!entry?.stub || !viewing) return [{ reply: refuse('viewing_not_found') }];

    const { stub } = entry;
    if (seen && !isLatest(seen, stub)) {
      return [{ reply: refuse('conflict', [{ entity: 'stub', record: stub }]) }];
    }
    const after = { ...stub, version: stub.version + 1, updatedAt: at };
    const changes = [change('viewing', viewing, null), change('stub', stub, after)];
    return [{ reply: accept('saved', [{ entity: 'stub', record: after }]), write: { changes } }];
  });
}
