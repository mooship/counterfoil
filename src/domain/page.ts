import { z } from 'zod';
import { idSchema } from './record.ts';

/** Reading and checking many more records may take longer than a Worker has on the free plan. */
export const MAX_PAGE_SIZE = 50;

/** Where a page ended: what its last item was sorted by, then its ID to settle a tie. */
const cursorSchema = z.strictObject({
  sortedBy: z.union([z.iso.date(), z.int(), z.null()]),
  id: idSchema,
});
export type Cursor = z.infer<typeof cursorSchema>;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const limitSchema = z.int().min(1).max(MAX_PAGE_SIZE);
const afterSchema = z.string().max(200).transform(parseJson);

/** Which page of a list. A caller sends `after` as it came with the page before, whatever is in it. */
export const pageFields = {
  limit: limitSchema.default(MAX_PAGE_SIZE),
  after: afterSchema.pipe(cursorSchema).optional(),
};

/**
 * The same in an address, where a number is text. A day on which something was watched is
 * private and addresses are kept in many places, so no list that is sorted by one fits here.
 */
export const pageInAddressSchema = z.strictObject({
  after: afterSchema.pipe(cursorSchema.extend({ sortedBy: z.int().nullable() })).optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(limitSchema)
    .default(MAX_PAGE_SIZE),
});

export function cursorText(cursor: Cursor | null): string | null {
  return cursor && JSON.stringify(cursor);
}
