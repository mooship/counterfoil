import type { Change } from '#domain/change.ts';
import type { Page, PageRequest } from './page.ts';

export type RecordedChange = Change & {
  undoneAt: Date | null;
  /** Shared by the changes of one write. Null for a change older than write IDs. */
  writeId: string | null;
};

/** Read only, because `Library.save` is the one way to add to it. */
export type ChangeLog = {
  findChange(id: string): Promise<RecordedChange | null>;
  /** Every change of one write, in the order they were made. */
  findWrite(writeId: string): Promise<RecordedChange[]>;
  /** Newest first. */
  listChanges(
    filter: { recordId?: string | undefined },
    page: PageRequest,
  ): Promise<Page<RecordedChange>>;
};
