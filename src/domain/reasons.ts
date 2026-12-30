import { z } from 'zod';

/**
 * Every reason there is for what the owner thought of something, in the order that a set of
 * them has. Records and exports hold the codes, so one that is in use is never removed or given
 * another meaning.
 */
export const reasons = [
  { code: 'great_characters', kind: 'praise' },
  { code: 'gripping', kind: 'praise' },
  { code: 'smart_ideas', kind: 'praise' },
  { code: 'great_setting', kind: 'praise' },
  { code: 'beautiful_visuals', kind: 'praise' },
  { code: 'funny', kind: 'praise' },
  { code: 'proper_ending', kind: 'praise' },
  { code: 'loose_plot', kind: 'complaint' },
  { code: 'too_slow', kind: 'complaint' },
  { code: 'weak_characters', kind: 'complaint' },
  { code: 'weak_ending', kind: 'complaint' },
  { code: 'propaganda', kind: 'complaint' },
] as const;

export const reasonSchema = z.enum(reasons.map(({ code }) => code));
export type Reason = z.infer<typeof reasonSchema>;

/** A set: each at most once, in the order of the list. */
export const reasonsSchema = z
  .array(reasonSchema)
  .max(reasons.length)
  .transform((said) => reasonSchema.options.filter((code) => said.includes(code)));

export function isSameReasons(one: readonly Reason[], other: readonly Reason[]): boolean {
  return one.join() === other.join();
}
