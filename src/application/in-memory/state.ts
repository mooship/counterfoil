import type { ChangeEntity } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import type { Cursor } from '#domain/page.ts';
import type { JobName } from '#domain/scheduled-job.ts';
import type { Season } from '#domain/season.ts';
import type { ExternalId } from '#domain/title.ts';
import { seasonFitsKind } from '#domain/viewing.ts';
import type { RecordedChange } from '../ports/change-log.ts';
import type { JobState } from '../ports/jobs.ts';
import type { KeyedRequest, LibraryEntry } from '../ports/library.ts';
import { type Page, type PageRequest, pageSize, toPage } from '../ports/page.ts';
import type { Contested } from '../writes.ts';

type RecordOf<Entity extends ChangeEntity> = Extract<LibraryRecord, { entity: Entity }>['record'];

/** Enough to say again what became of a write. */
export type Answer = { writeId: string; contested: Contested };

/** Beside the records, because they are the catalogue's and not the owner's. */
export type SeasonsOfSeries = {
  /** The record that they came from. */
  link: ExternalId;
  /** When they were first asked for. */
  createdAt: Date;
  /** When they were last asked for. */
  updatedAt: Date;
  /** When the catalogue last answered, and null if it never did. */
  answeredAt: Date | null;
  endYear: number | null;
  seasons: readonly (Season & { id: string; createdAt: Date })[];
};

export type InMemoryState = {
  /** By ID. */
  records: ReadonlyMap<string, LibraryRecord>;
  changes: readonly RecordedChange[];
  /** By key. */
  requests: ReadonlyMap<string, { request: KeyedRequest; answers: Answer[] }>;
  /** By title ID. */
  seasons: ReadonlyMap<string, SeasonsOfSeries>;
  jobs: ReadonlyMap<JobName, JobState>;
};

export function recordsOf<Entity extends ChangeEntity>(
  { records }: Pick<InMemoryState, 'records'>,
  entity: Entity,
): RecordOf<Entity>[] {
  return [...records.values()]
    .filter((item) => item.entity === entity)
    .map(({ record }) => record as RecordOf<Entity>);
}

export const byId = (one: { id: string }, other: { id: string }) => (one.id < other.id ? -1 : 1);

export function entriesIn(state: InMemoryState): LibraryEntry[] {
  return recordsOf(state, 'title').map((title) => {
    const stub = recordsOf(state, 'stub').find(({ titleId }) => titleId === title.id) ?? null;
    return {
      title,
      stub,
      viewings: recordsOf(state, 'viewing')
        .filter(({ stubId }) => stubId === stub?.id)
        .sort(byId),
      suggestions: recordsOf(state, 'suggestion')
        .filter(({ titleId }) => titleId === title.id)
        .sort(byId),
    };
  });
}

/** Holds to what the database would: nothing points to a missing record, and seasons fit. */
export function checkRelations(state: Pick<InMemoryState, 'records'>): void {
  const titles = new Map(recordsOf(state, 'title').map((title) => [title.id, title]));
  const stubs = new Map(recordsOf(state, 'stub').map((stub) => [stub.id, stub]));
  for (const { titleId } of [...stubs.values(), ...recordsOf(state, 'suggestion')]) {
    if (!titles.has(titleId)) throw new Error('A record points to a missing title');
  }
  for (const { stubId, seasonNumber } of recordsOf(state, 'viewing')) {
    const title = titles.get(stubs.get(stubId)?.titleId ?? '');
    if (!title) throw new Error('A viewing points to a missing stub');
    if (!seasonFitsKind(title.kind, seasonNumber)) {
      throw new Error('A series viewing needs a season number, and a film viewing has none');
    }
  }
}

/** Highest first, with nothing after everything, and ties settled by ID. */
function comesBefore(one: Cursor, other: Cursor): boolean {
  if (one.sortedBy === other.sortedBy) return one.id > other.id;
  if (one.sortedBy === null || other.sortedBy === null) return other.sortedBy === null;
  return one.sortedBy > other.sortedBy;
}

export function pageOf<Item>(
  all: readonly Item[],
  cursorOf: (item: Item) => Cursor,
  request: PageRequest,
): Page<Item> {
  const { after } = request;
  const following = all
    .filter((item) => !after || comesBefore(after, cursorOf(item)))
    .sort((one, other) => (comesBefore(cursorOf(one), cursorOf(other)) ? -1 : 1));
  return toPage(following, pageSize(request), cursorOf);
}
