import type { Context, TypedResponse } from 'hono';
import type { RequestResult } from '#application/answer-request.ts';
import type { ErrorCode } from '#application/error.ts';
import type { LinkResult } from '#application/link-title.ts';
import { type LinkProblem, linkProblems, refusals } from '#application/refusals.ts';
import type { ItemReply, RefusalCode } from '#domain/item-reply.ts';
import { type ApiEnvironment, failure } from '../failure.ts';

/** The status of each refusal. `refusals` and `linkProblems` have the messages, which MCP shares. */
const refusalStatuses = {
  title_not_found: 404,
  viewing_not_found: 404,
  change_not_found: 404,
  suggestion_not_found: 404,
  rule_not_found: 404,
  title_exists: 409,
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
} as const satisfies Record<RefusalCode, number>;

const linkStatuses = {
  no_title: 404,
  no_record: 404,
  already_linked: 409,
  kind_differs: 409,
  imdb_differs: 409,
  held_by_another: 409,
  conflict: 409,
  provider_failed: 502,
} as const satisfies Record<LinkProblem, number>;

type RefusedBody = { error: { code: ErrorCode; message: string } };

/** A failure whose type tells the client's types that an answer may be one. */
export async function refused(context: Context<ApiEnvironment>, code: ErrorCode) {
  return (await failure(context, code)) as Response & TypedResponse<RefusedBody, 404, 'json'>;
}

const shown = (item: ItemReply) =>
  item.ok ? item : { ...item, message: refusals[item.code].message };

/**
 * One item answers with its own status. Several answer with 207 if any was refused, and
 * the body says which. It is the same body in every case, so a conflict comes with the
 * records as they are now.
 */
export async function answerItems(context: Context<ApiEnvironment>, result: RequestResult) {
  if (!result.ok) return refused(context, result.code);
  const { isRepeat, items } = result;
  const reply = { isRepeat, items: items.map(shown) };
  const refusal = items.find((item) => !item.ok);
  if (!refusal) return context.json(reply, 200);
  if (items.length > 1) return context.json(reply, 207);
  context.set('errorCode', refusal.code);
  return context.json(reply, refusalStatuses[refusal.code]);
}

export function answerLink(context: Context<ApiEnvironment>, result: LinkResult) {
  if (result.ok) return context.json({ title: result.title }, 200);
  const { ok: _, problem, ...details } = result;
  context.set('errorCode', problem);
  const error = { code: problem, message: linkProblems[problem], ...details };
  return context.json({ error }, linkStatuses[problem]);
}
