import { todayIn } from '#domain/day.ts';
import type { EditViewing } from '#domain/edit-viewing.ts';
import { positionAfter } from '#domain/order-watchlist.ts';
import { isSameReasons } from '#domain/reasons.ts';
import { isLatest, type Stub } from '#domain/stub.ts';
import type { Title } from '#domain/title.ts';
import { seasonFitsKind, type Viewing } from '#domain/viewing.ts';
import { knownPartOf, viewingDateSchema } from '#domain/viewing-date.ts';
import { joiningPosition } from '#domain/watchlist-place.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
} from './answer-request.ts';
import { canonicalJson } from './canonical-json.ts';
import type { LogPorts } from './log-viewings.ts';
import { readTimeZone } from './preferences.ts';

/** The viewing as it is to be. What was not said stays. */
function corrected(viewing: Viewing, input: EditViewing): Viewing {
  const { seasonNumber, completed, watchedOn, datePrecision, rating, reaction, reasons } = input;
  const isSameDate = watchedOn === undefined && datePrecision === undefined;
  const said = { watchedOn: watchedOn ?? null, datePrecision: datePrecision ?? 'unknown' } as const;
  const date = isSameDate
    ? { watchedOn: viewing.watchedOn, datePrecision: viewing.datePrecision }
    : { watchedOn: knownPartOf(said), datePrecision: said.datePrecision };
  return {
    ...viewing,
    ...viewingDateSchema.parse(date),
    ...(seasonNumber !== undefined && { seasonNumber }),
    ...(completed !== undefined && { completed }),
    ...(rating !== undefined && { rating }),
    ...(reaction !== undefined && { reaction }),
    ...(reasons !== undefined && { reasons: reasons ?? [] }),
  };
}

/**
 * What a correction makes of the stub. A film's rating that is the same as that of its only
 * viewing is taken to have come from it, and is corrected with it. One that the owner cleared
 * or set differently stays. Its reasons follow likewise, if the stub has those of the viewing
 * and ends up with its rating. A film that turns out to have been finished is watched.
 */
function stubAfter(
  stub: Stub,
  { kind }: Title,
  { before, after, isOnly }: { before: Viewing; after: Viewing; isOnly: boolean },
): Stub {
  if (kind !== 'film') return stub;
  const followsRating = isOnly && stub.rating === before.rating;
  const isNowFinished = after.completed && !before.completed;
  const rating = followsRating ? after.rating : stub.rating;
  const followsReasons =
    isOnly &&
    !isSameReasons(before.reasons, after.reasons) &&
    isSameReasons(stub.reasons, before.reasons) &&
    rating === after.rating;
  return {
    ...stub,
    rating,
    ...(followsReasons && { reasons: after.reasons }),
    ...(isNowFinished && { status: 'watched' as const }),
  };
}

/** Corrects a viewing that was logged wrongly, under the same rules as logging it. */
export function editViewing(
  ports: LogPorts,
  input: EditViewing,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'edit_viewing', input, sender };
  return answerRequest(ports, request, async ({ at, change }) => {
    const { viewingId, seen } = input;
    const entry = await ports.library.findEntryOfViewing(viewingId);
    const viewing = entry?.viewings.find(({ id }) => id === viewingId);
    if (!entry?.stub || !viewing) return [{ reply: refuse('viewing_not_found') }];

    const { title, stub } = entry;
    if (seen && !isLatest(seen, stub)) {
      return [{ reply: refuse('conflict', [{ entity: 'stub', record: stub }]) }];
    }
    const made = corrected(viewing, input);
    if (!seasonFitsKind(title.kind, made.seasonNumber)) {
      const code = title.kind === 'series' ? 'season_needed' : 'season_not_allowed';
      return [{ reply: refuse(code) }];
    }
    const day = knownPartOf(made);
    if (day !== null && day > todayIn(await readTimeZone(ports), at)) {
      return [{ reply: refuse('date_in_future') }];
    }
    const records = (now: Viewing, its: Stub) => [
      { entity: 'viewing' as const, record: now },
      { entity: 'stub' as const, record: its },
    ];
    if (canonicalJson(made) === canonicalJson(viewing)) {
      return [{ reply: accept('unchanged', records(viewing, stub)) }];
    }

    const after = { ...made, updatedAt: at };
    const isOnly = entry.viewings.length === 1;
    const changed = stubAfter(stub, title, { before: viewing, after, isOnly });
    const stubNow = {
      ...changed,
      // Finished, it leaves the watchlist.
      watchlistPosition: positionAfter(stub, changed, joiningPosition(at, 0)),
      version: stub.version + 1,
      updatedAt: at,
    };
    const changes = [change('stub', stub, stubNow), change('viewing', viewing, after)];
    const formerStatus = stub.status === stubNow.status ? null : stub.status;
    const reply = accept('saved', records(after, stubNow), { formerStatus });
    return [{ reply, write: { changes } }];
  });
}
