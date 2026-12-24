import { z } from 'zod';
import { idSchema } from './record.ts';

export const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 50;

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

/** Which page of a list. A caller sends `after` as it came with the page before, whatever is in it. */
export const pageFields = {
  limit: limitSchema.default(DEFAULT_PAGE_SIZE),
  after: z.string().max(200).transform(parseJson).pipe(cursorSchema).optional(),
};

/** The same in an address, where a number is text. */
export const pageInAddressSchema = z.strictObject({
  ...pageFields,
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(limitSchema)
    .default(DEFAULT_PAGE_SIZE),
});

export function cursorText(cursor: Cursor | null): string | null {
  return cursor && JSON.stringify(cursor);
}
