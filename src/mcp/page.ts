import { z } from 'zod';
import { pageFields } from '#domain/page.ts';

const afterText = 'For the next page: `next` from the last answer, unchanged.';

/**
 * Pages of a list that is worked out as a whole, where `after` is how many items came
 * before. A list from the database has a cursor of its own instead.
 */
export function pageInput(size: number) {
  return {
    limit: z.int().min(1).max(size).default(size),
    after: z.string().max(6).regex(/^\d+$/).optional().describe(afterText),
  };
}

export function sliceOf<Item>(items: readonly Item[], after: string | undefined, limit: number) {
  const start = Number(after ?? 0);
  const end = start + limit;
  return { items: items.slice(start, end), next: end < items.length ? String(end) : null };
}

/** As many as one page of a list holds, as a model reads all of them. */
const PAGE_SIZE = 20;

/** For a list that the database pages, with a cursor of its own. */
export const cursorInput = {
  limit: pageFields.limit.unwrap().max(PAGE_SIZE).default(PAGE_SIZE),
  after: pageFields.after.describe(afterText),
};

export const nextSchema = z
  .string()
  .nullable()
  .describe('Send as `after` for the next page. Null on the last.');

export function moreText(next: string | null): string {
  return next === null
    ? ''
    : ` There are more: call again with after set to ${next} exactly, and the rest unchanged.`;
}
