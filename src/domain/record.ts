import { z } from 'zod';

export const idSchema = z.uuidv7();

/** A date in the library is a `Date`, and in the JSON of the audit trail an ISO string. */
export const timestampSchema = z
  .union([z.date(), z.iso.datetime().transform((text) => new Date(text))])
  // A year of five digits is written in a form that would not be read back.
  .pipe(z.date().min(new Date(0)).max(new Date('9999-12-31T23:59:59.999Z')));

export const recordSchema = z.object({
  id: idSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

/**
 * Half an emoji, left by cutting text short, and a zero byte would not be read back
 * as they were written. An accent is joined to its letter, so that text which looks
 * the same is the same.
 */
export function textSchema(maxLength: number) {
  return z
    .string()
    .overwrite((text) => text.toWellFormed().replaceAll('\0', '').normalize('NFC'))
    .trim()
    .min(1)
    .max(maxLength);
}

export const reactionSchema = textSchema(4000);

/**
 * Names whose order means nothing: each appears once, in a fixed order. One record
 * holds a limited number, so that a full batch still fits in what a database takes at once.
 */
export const nameSetSchema = z
  .array(textSchema(100))
  .max(50)
  .transform((names) => [...new Set(names)].sort());
