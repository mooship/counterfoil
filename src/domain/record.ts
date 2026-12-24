import { z } from 'zod';

export const idSchema = z.uuidv7();

/** A date in the library is a `Date`, and in the JSON of the audit trail an ISO string. */
export const timestampSchema = z.union([
  z.date(),
  z.iso.datetime().transform((text) => new Date(text)),
]);

export const recordSchema = z.object({
  id: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

/** Half an emoji, left by cutting text short, would not be read back as it was written. */
export function textSchema(maxLength: number) {
  return z
    .string()
    .overwrite((text) => text.toWellFormed())
    .trim()
    .min(1)
    .max(maxLength);
}

export const reactionSchema = textSchema(4000);

/** Names whose order means nothing: each appears once, in a fixed order. */
export const nameSetSchema = z
  .array(textSchema(100))
  .transform((names) => [...new Set(names)].sort());
