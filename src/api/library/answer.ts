import type { Context, TypedResponse } from 'hono';
import { type RequestResult, refuse } from '#application/answer-request.ts';
import { type ErrorCode, errorMessages } from '#application/error.ts';
import { refusals } from '#application/refusals.ts';
import type { ItemReply, RefusalCode } from '#domain/item-reply.ts';
import { type ApiEnvironment, failure, type statuses } from '../failure.ts';

/** The status of each refusal. `refusals` has the messages, which MCP shares. */
const refusalStatuses = {
  title_not_found: 404,
  viewing_not_found: 404,
  change_not_found: 404,
  suggestion_not_found: 404,
  rule_not_found: 404,
  record_not_found: 404,
  title_exists: 409,
  held_by_another: 409,
  already_linked: 409,
  kind_differs: 409,
  imdb_differs: 409,
  dismissed_before: 409,
  seen_before: 409,
  already_resolved: 409,
  too_many_rules: 409,
  conflict: 409,
  already_undone: 409,
  newer_change: 409,
  season_needed: 422,
  season_not_allowed: 422,
  date_in_future: 422,
  status_needed: 422,
  catalogue_failed: 502,
} as const satisfies Record<RefusalCode, number>;

type Refused = Extract<ItemReply, { ok: false }>;

/** A failure whose type tells the client's types that an answer may be one. */
async function failed<Code extends ErrorCode>(context: Context<ApiEnvironment>, code: Code) {
  type Body = { error: { code: Code; message: string } };
  return (await failure(context, code)) as Response &
    TypedResponse<Body, (typeof statuses)[Code], 'json'>;
}

const withMessage = <Item extends { code: RefusalCode }>(item: Item) => ({
  ...item,
  message: refusals[item.code].message,
});

function answerRefusal(context: Context<ApiEnvironment>, { ok: _, ...refusal }: Refused) {
  context.set('errorCode', refusal.code);
  return context.json({ error: withMessage(refusal) }, refusalStatuses[refusal.code]);
}

export const answerNoTitle = (context: Context<ApiEnvironment>) =>
  answerRefusal(context, refuse('title_not_found'));

/** For a route that takes one thing. A refusal is an error, with the records as they are now. */
export async function answerItem(context: Context<ApiEnvironment>, result: RequestResult) {
  if (!result.ok) return failed(context, result.code);
  const [item] = result.items;
  if (!item) throw new Error('A request for one thing has one reply');
  if (!item.ok) return answerRefusal(context, item);
  const { ok: _, ...reply } = item;
  return context.json({ isRepeat: result.isRepeat, ...reply }, 200);
}

/**
 * For a route that takes a batch. It is a success only if every item was accepted. One item
 * alone is refused as it is by `answerItem`, and of several the error says what became of
 * each, in order.
 */
export async function answerItems(context: Context<ApiEnvironment>, result: RequestResult) {
  if (!result.ok) return failed(context, result.code);
  const { isRepeat, items } = result;
  const accepted = items.flatMap((item) => (item.ok ? [item] : []));
  if (accepted.length === items.length) return context.json({ isRepeat, items: accepted }, 200);
  const [first] = items;
  if (first && !first.ok && items.length === 1) return answerRefusal(context, first);

  const code = 'not_all_saved';
  context.set('errorCode', code);
  const each = items.map((item) => (item.ok ? item : withMessage(item)));
  const error = { code, message: errorMessages[code], isRepeat, items: each } as const;
  return context.json({ error }, 207);
}
