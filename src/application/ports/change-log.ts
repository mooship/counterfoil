import type { Change } from '#domain/change.ts';
import type { Page, PageRequest } from './page.ts';
import type { TitleRef } from './taste.ts';

export type RecordedChange = Change & {
  undoneAt: Date | null;
  /** Shared by the changes of one write. Null for a change older than write IDs. */
  writeId: string | null;
};

/** As much of a change of the watchlist's order as tells whether it still stands. */
export type Reorder = Pick<
  RecordedChange,
  'id' | 'writeId' | 'operation' | 'createdAt' | 'undoneAt'
>;

/** Read only, because `Library.save` is the one way to add to it. */
export type ChangeLog = {
  findChange(id: string): Promise<RecordedChange | null>;
  /** Every change of one write, in the order they were made. */
  findWrite(writeId: string): Promise<RecordedChange[]>;
  /**
   * For each title, stub or suggestion, the title it is about: as it is now, or as it last
   * was if it is gone. Null for anything else. One result for each ID, in the same order.
   */
  findTitlesOf(recordIds: readonly string[]): Promise<(TitleRef | null)[]>;
  /** The changes of order that were made after this change, oldest first. */
  listReordersAfter(changeId: string): Promise<Reorder[]>;
  /** Newest first. */
  listChanges(
    filter: { recordId?: string | undefined },
    page: PageRequest,
  ): Promise<Page<RecordedChange>>;
};
