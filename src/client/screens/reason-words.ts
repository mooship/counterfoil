import type { Reason } from '#domain/reasons.ts';
import { languageTag } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';

export type ReasonKind = 'praise' | 'complaint';

/*
 * The domain's list again, as types only, so that the schema library is not fetched with the
 * screens. A test holds the two to each other: the same codes, kinds and order.
 */
export const reasonKinds: Record<Reason, ReasonKind> = {
  great_characters: 'praise',
  gripping: 'praise',
  smart_ideas: 'praise',
  great_setting: 'praise',
  beautiful_visuals: 'praise',
  funny: 'praise',
  proper_ending: 'praise',
  loose_plot: 'complaint',
  too_slow: 'complaint',
  weak_characters: 'complaint',
  weak_ending: 'complaint',
  propaganda: 'complaint',
};

const words: Record<Reason, () => string> = {
  great_characters: m.reason_great_characters,
  gripping: m.reason_gripping,
  smart_ideas: m.reason_smart_ideas,
  great_setting: m.reason_great_setting,
  beautiful_visuals: m.reason_beautiful_visuals,
  funny: m.reason_funny,
  proper_ending: m.reason_proper_ending,
  loose_plot: m.reason_loose_plot,
  too_slow: m.reason_too_slow,
  weak_characters: m.reason_weak_characters,
  weak_ending: m.reason_weak_ending,
  propaganda: m.reason_propaganda,
};

/*
 * A newer server may send a code that this version of the app does not have, as it stays open
 * over a deployment. Such a code is not shown, and is kept with the others.
 */
export const isKnown = (code: Reason): boolean => Object.hasOwn(words, code);

export const reasonName = (code: Reason): string => words[code]();

/** Each at most once, in the order of the list, as the server keeps them. Unknown ones last. */
export const inOrder = (codes: readonly Reason[]): Reason[] => [
  ...(Object.keys(reasonKinds) as Reason[]).filter((code) => codes.includes(code)),
  ...new Set(codes.filter((code) => !isKnown(code))),
];

/** Which kinds a rating offers. The server takes any code with any rating. */
export function kindsFor(rating: number | null): ReasonKind[] {
  if (rating === null) return [];
  if (rating >= 8) return ['praise'];
  return rating >= 5 ? ['praise', 'complaint'] : ['complaint'];
}

/** As a list is written in the owner's language. */
export const listOfReasons = (codes: readonly Reason[]): string =>
  new Intl.ListFormat(languageTag()).format(codes.filter(isKnown).map(reasonName));
