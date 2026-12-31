import type { AddTitle } from '#domain/add-title.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import type { Status } from '#domain/status.ts';
import type { Title } from '#domain/title.ts';
import {
  accept,
  answerRequest,
  type Making,
  type PlannedItem,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { firstStub } from './plan-stubs.ts';
import type { Library, LibraryEntry } from './ports/library.ts';

/** Enough to choose from, as each may come with a long overview. */
const MAX_SAME_TITLES = 5;

/** Two titles may share a name, but not knowing a year does not make them different. */
function mayBeTheSame(one: Pick<Title, 'kind' | 'year'>, other: Pick<Title, 'kind' | 'year'>) {
  return (
    one.kind === other.kind && (one.year === null || other.year === null || one.year === other.year)
  );
}

/**
 * A title that the library has, as a refusal shows it. Where a status was asked, which the
 * title does not get, its stub follows to say how it stands.
 */
export function heldRecords(
  { title, stub }: Pick<LibraryEntry, 'title' | 'stub'>,
  status: Status | undefined,
): LibraryRecord[] {
  const record = { entity: 'title', record: title } as const;
  return status && stub ? [record, { entity: 'stub', record: stub }] : [record];
}

/** A title that is new, with its stub if a status came with it, all in one write. */
export function newTitle(
  title: Title,
  status: Status | undefined,
  make: Making,
  told: Parameters<typeof accept>[2] = {},
): PlannedItem {
  const stub = status && firstStub(title, status, make);
  const records: LibraryRecord[] = [{ entity: 'title', record: title }];
  if (stub) records.push({ entity: 'stub', record: stub.stub });
  const changes = [make.change('title', null, title), ...(stub?.write?.changes ?? [])];
  return { reply: accept('saved', records, told), write: { changes } };
}

/** The titles in the library that may be this one, as far as its name and year tell. */
export async function sameTitles(
  library: Pick<Library, 'matchNames'>,
  wanted: Pick<Title, 'kind' | 'name' | 'year'>,
  status?: Status,
) {
  const matches = await library.matchNames([wanted.name]);
  return matches
    .flatMap(({ entries }) => entries)
    .filter(({ title }) => mayBeTheSame(title, wanted))
    .slice(0, MAX_SAME_TITLES)
    .flatMap((entry) => heldRecords(entry, status));
}

/** A status is only of a new title. One that the library has is changed by `updateStubs`. */
export type WithStatus<Input> = Input & { status?: Status | undefined };

/**
 * Adds a title that no catalogue has, unless the library seems to have it already. Two
 * requests at the same moment can both add it, which leaves one to be undone.
 */
export function addTitle(
  ports: WritePorts,
  input: WithStatus<AddTitle>,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'add_title', input, sender };
  return answerRequest(ports, request, async (make) => {
    const { isDifferent, status, ...fields } = input;
    const same = isDifferent ? [] : await sameTitles(ports.library, fields, status);
    if (same.length > 0) return [{ reply: refuse('title_exists', same) }];

    const title: Title = {
      ...fields,
      id: make.newId(),
      createdAt: make.at,
      updatedAt: make.at,
      imageRef: null,
      externalIds: [],
      source: 'manual',
      sourceLicence: null,
      refreshedAt: null,
    };
    return [newTitle(title, status, make)];
  });
}
