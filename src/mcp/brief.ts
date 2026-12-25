import type { DatePrecision } from '#domain/viewing-date.ts';

/*
 * The text of an answer is for an app that shows a model no structured content. It has one
 * short line for each item, with what it takes to go on: the IDs and what tells one from
 * another. The data has the rest.
 */

/** As much of a reaction or reason as a line holds. */
const BRIEF = 100;

export function brief(text: string | null, length: number = BRIEF): string | null {
  if (text === null || text.length <= length) return text;
  return `${text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '')}…`;
}

/** A date with no more of it than is known. */
export function dayOf(watchedOn: string | null, precision: DatePrecision): string | null {
  const length = { day: 10, month: 7, year: 4, unknown: 0 }[precision];
  return watchedOn?.slice(0, length) ?? null;
}
