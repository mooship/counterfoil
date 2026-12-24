import type { ChangeLog, RecordedChange } from './ports/change-log.ts';
import type { PageRequest } from './ports/page.ts';

/** The record by which the title of a change is found. Null for a taste rule, which has none. */
function recordOfTitle({ entity, before, after }: RecordedChange): string | null {
  const record = after ?? before;
  if (!record || entity === 'taste_rule') return null;
  // A viewing knows only its stub.
  return 'stubId' in record ? record.stubId : record.id;
}

/** The recent changes, each with the title it was about, which may be gone by now. */
export async function listChanges(
  { changeLog }: { changeLog: Pick<ChangeLog, 'listChanges' | 'findTitlesOf'> },
  page: PageRequest,
) {
  const { items, next } = await changeLog.listChanges({}, page);
  const recordIds = [...new Set(items.flatMap((change) => recordOfTitle(change) ?? []))];
  const found = recordIds.length > 0 ? await changeLog.findTitlesOf(recordIds) : [];
  const titles = new Map(recordIds.map((id, place) => [id, found[place] ?? null]));
  return {
    items: items.map((change) => ({
      ...change,
      title: titles.get(recordOfTitle(change) ?? '') ?? null,
    })),
    next,
  };
}
