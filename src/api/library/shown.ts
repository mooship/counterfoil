import type { Change } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import type { Title } from '#domain/title.ts';

/*
 * Titles as the API gives them. Where an image is stays on the server: the app asks
 * `/api/image/:id`, and only needs to know whether there is anything to ask for. Every
 * answer that holds a title goes through here.
 */

export function shownTitle({ imageRef, ...title }: Title) {
  return { ...title, hasImage: imageRef !== null };
}

export function shownRecord(each: LibraryRecord) {
  return each.entity === 'title' ? { ...each, record: shownTitle(each.record) } : each;
}

/** A thing listed with its title, such as a stub. */
export function withShownTitle<Item extends { title: Title }>(item: Item) {
  return { ...item, title: shownTitle(item.title) };
}

/** A change to a title holds the title as it was and as it became. */
export function shownChange<Extra>(change: Change & Extra) {
  if (change.entity !== 'title') return change;
  const { before, after } = change;
  return { ...change, before: before && shownTitle(before), after: after && shownTitle(after) };
}
