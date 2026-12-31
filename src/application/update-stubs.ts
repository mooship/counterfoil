import { localDateOf, MAX_LOCAL_SEASON_DATES } from '#domain/season.ts';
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

/** The dates with that of one season set or cleared. */
function withDate(stub: Stub, { season, date }: NonNullable<Item['localSeasonDate']>) {
  const others = stub.localSeasonDates.filter((each) => each.season !== season);
  const dates = date === null ? others : [...others, { season, date }];
  return dates.sort((one, other) => one.season - other.season);
}

function change({ stub }: StubDraft, item: Item): StubDraft['stub'] {
  const { status, rating, reaction, reasons, whereWatched, tags, localSeasonDate } = item;
  return {
    ...stub,
    ...(status !== undefined && { status }),
    ...(rating !== undefined && { rating }),
    ...(reaction !== undefined && { reaction }),
    ...(reasons !== undefined && { reasons: reasons ?? [] }),
    ...(whereWatched !== undefined && { whereWatched }),
    ...(tags !== undefined && { tags: tags ?? [] }),
    ...(localSeasonDate && { localSeasonDates: withDate(stub, localSeasonDate) }),
  };
}

type Item = UpdateStubs['stubs'][number];

/** Why an item cannot set its date, if it cannot. */
function dateRefusal({ entry, stub }: StubDraft, { localSeasonDate }: Item) {
  if (!localSeasonDate) return null;
  // An import can bring a date on a film, which has to be possible to clear.
  const isSet = localSeasonDate.date !== null;
  if (isSet && entry.title.kind !== 'series') return 'season_not_allowed';
  const isFull = withDate(stub, localSeasonDate).length > MAX_LOCAL_SEASON_DATES;
  return isFull ? 'too_many_season_dates' : null;
}

/** Whether a stub says something that the item would replace or clear. */
function replacesWords(stub: Stub, item: Item): boolean {
  const isReplaced = (is: unknown, wanted: unknown) =>
    is !== null && wanted !== undefined && canonicalJson(is) !== canonicalJson(wanted);
  const { localSeasonDate: said } = item;
  const date = said && localDateOf(stub.localSeasonDates, said.season);
  return (
    (date !== undefined && isReplaced(date, said?.date)) ||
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
      const refusal = dateRefusal(draft, item);
      if (refusal) return { reply: refuse(refusal) };
      draft.stub = change(draft, item);
      draft.hasStatus = true;
      return {};
    }),
  );
}
