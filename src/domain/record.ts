import { z } from 'zod';
import { MAX_REACTION_LENGTH } from './bounds.ts';
import { withoutInvisible } from './invisible.ts';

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
 * Half an emoji, left by cutting text short, would not be read back as it was written.
 * Control characters mean nothing here, and take up to six bytes each once stored. An
 * accent is joined to its letter, so that text which looks the same is the same. What
 * cannot be seen goes too, as it could hide words that only a model would read.
 */
function cleaned(text: string): string {
  const printed = text
    .toWellFormed()
    .replaceAll('\t', ' ')
    .replace(/[^\P{Cc}\n]/gu, '');
  return withoutInvisible(printed);
}

/**
 * How much longer text may be before it is cleaned. A letter takes up to three code units
 * with its accents apart, and what cannot be seen comes on top.
 */
const RAW_PER_KEPT = 4;

/**
 * Text that may still fit once it is cleaned. Any longer is refused unread: putting a long
 * run of accents in order takes time that grows with its square.
 */
const rawTextSchema = (maxLength: number) =>
  z.string().max(maxLength * RAW_PER_KEPT, { abort: true });

/** Text of one line. */
export function textSchema(maxLength: number) {
  return rawTextSchema(maxLength)
    .overwrite((text) => cleaned(text).replace(/[\n\u2028\u2029]/g, ' '))
    .trim()
    .min(1)
    .max(maxLength);
}

/** Text that may have line breaks. */
export function proseSchema(maxLength: number) {
  return rawTextSchema(maxLength).overwrite(cleaned).trim().min(1).max(maxLength);
}

export const reactionSchema = proseSchema(MAX_REACTION_LENGTH);

export const MAX_NAMES_IN_SET = 20;

/**
 * Names whose order means nothing: each appears once, in a fixed order. One record
 * holds a limited number, so that a full batch still fits in what a database takes at once.
 */
export const nameSetSchema = z
  .array(textSchema(100))
  .max(MAX_NAMES_IN_SET)
  .transform((names) => [...new Set(names)].sort());
