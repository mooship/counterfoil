import { LIST_TEXT_LIMIT } from '#domain/taste-profile.ts';

/** A text as far as a list gives it, without half a character at the end. */
export function cut(text: string | null, limit: number = LIST_TEXT_LIMIT) {
  const isCut = text !== null && text.length > limit;
  const kept = isCut ? text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '') : text;
  return { text: kept, isCut };
}

export function reactionOf(reaction: string | null, limit?: number) {
  const { text, isCut } = cut(reaction, limit);
  return { reaction: text, isReactionCut: isCut };
}
