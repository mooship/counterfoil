import type { Change } from '#domain/change.ts';
import type { Page, PageRequest } from './page.ts';

export type RecordedChange = Change & { undoneAt: Date | null };

/** Read only, because `Library.save` is the one way to add to it. */
export type ChangeLog = {
  findChange(id: string): Promise<RecordedChange | null>;
  /** Newest first. */
  listChanges(
    filter: { recordId?: string | undefined },
    page: PageRequest,
  ): Promise<Page<RecordedChange>>;
};
