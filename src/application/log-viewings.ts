import type { LogViewings } from '#domain/log-viewings.ts';
import { overallRatingAfterViewing } from '#domain/rating.ts';
import { statusAfterViewing } from '#domain/status.ts';
import { findRepeat, seasonFitsKind, type Viewing } from '#domain/viewing.ts';
import { knownPartOf, todayIn, viewingDateSchema } from '#domain/viewing-date.ts';
import {
  accept,
  answerRequest,
  type Making,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { planStubs, type StubDraft } from './plan-stubs.ts';

type ViewingToLog = LogViewings['viewings'][number];

/** Where a day begins first. A date that has not come there has not come anywhere. */
const EARLIEST_TIME_ZONE = 'Pacific/Kiritimati';

function viewingFrom(item: ViewingToLog, stubId: string, { at, newId }: Making): Viewing {
  const { seasonNumber, completed, rating, reaction, datePrecision } = item;
  const date = viewingDateSchema.parse({ watchedOn: knownPartOf(item), datePrecision });
  const made = { id: newId(), createdAt: at, updatedAt: at, stubId };
  return { ...made, seasonNumber, completed, rating, reaction, ...date };
}

/** Adds the viewing to the draft, and the effect that it has on the stub. */
function addTo(draft: StubDraft, item: ViewingToLog, make: Making): Viewing {
  const { title, viewings } = draft.entry;
  const viewing = viewingFrom(item, draft.stub.id, make);
  const rating = overallRatingAfterViewing({
    kind: title.kind,
    overall: draft.stub.rating,
    viewing: item.rating,
    isFirstViewing: viewings.length + draft.added.length === 0,
  });
  draft.stub = { ...draft.stub, rating, status: statusAfterViewing({ ...item, kind: title.kind }) };
  draft.added.push(viewing);
  return viewing;
}

/** Records viewings. One that is logged already is left as it is, whatever else its item says. */
export function logViewings(
  ports: WritePorts,
  input: LogViewings,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'log_viewings', input, sender };
  return answerRequest(ports, request, (make) => {
    const today = todayIn(EARLIEST_TIME_ZONE, make.at);

    return planStubs(ports.library, input.viewings, make, (item, draft) => {
      const { title, stub, viewings } = draft.entry;
      if (!seasonFitsKind(title.kind, item.seasonNumber)) {
        const code = title.kind === 'series' ? 'season_needed' : 'season_not_allowed';
        return { reply: refuse(code) };
      }
      const day = knownPartOf(item);
      if (day !== null && day > today) return { reply: refuse('date_in_future') };

      const stored = findRepeat(item, viewings, make.at);
      if (stored) {
        const records = [
          { entity: 'viewing', record: stored } as const,
          ...(stub ? [{ entity: 'stub', record: stub } as const] : []),
        ];
        return { reply: accept('already_logged', records) };
      }
      const added = findRepeat(item, draft.added, make.at);
      return added ? { viewing: added, isRepeat: true } : { viewing: addTo(draft, item, make) };
    });
  });
}
