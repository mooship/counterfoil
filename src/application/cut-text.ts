import { PROFILE_TEXT_LIMIT } from '#domain/taste-profile.ts';

/** A text as far as a list gives it, without half a character at the end. */
export function cut(text: string | null) {
  const isCut = text !== null && text.length > PROFILE_TEXT_LIMIT;
  const kept = isCut ? text.slice(0, PROFILE_TEXT_LIMIT).replace(/[\uD800-\uDBFF]$/, '') : text;
  return { text: kept, isCut };
}

export function reactionOf(reaction: string | null) {
  const { text, isCut } = cut(reaction);
  return { reaction: text, isReactionCut: isCut };
}
