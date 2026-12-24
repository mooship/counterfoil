import type { AddTitle } from '#domain/add-title.ts';
import type { Title } from '#domain/title.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import type { Library } from './ports/library.ts';

/** Enough to choose from, as each may come with a long overview. */
const MAX_SAME_TITLES = 5;

/** Two titles may share a name, but not knowing a year does not make them different. */
function mayBeTheSame(one: Pick<Title, 'kind' | 'year'>, other: Pick<Title, 'kind' | 'year'>) {
  return (
    one.kind === other.kind && (one.year === null || other.year === null || one.year === other.year)
  );
}

/** The titles in the library that may be this one, as far as its name and year tell. */
export async function sameTitles(
  library: Pick<Library, 'matchNames'>,
  wanted: Pick<Title, 'kind' | 'name' | 'year'>,
) {
  const matches = await library.matchNames([wanted.name]);
  return matches
    .flatMap(({ entries }) => entries)
    .filter(({ title }) => mayBeTheSame(title, wanted))
    .slice(0, MAX_SAME_TITLES)
    .map(({ title }) => ({ entity: 'title', record: title }) as const);
}

/**
 * Adds a title that no catalogue has, unless the library seems to have it already. Two
 * requests at the same moment can both add it, which leaves one to be undone.
 */
export function addTitle(
  ports: WritePorts,
  input: AddTitle,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'add_title', input, sender };
  return answerRequest(ports, request, async ({ at, newId, change }) => {
    const { isDifferent, ...fields } = input;
    const same = isDifferent ? [] : await sameTitles(ports.library, fields);
    if (same.length > 0) return [{ reply: refuse('title_exists', same) }];

    const title: Title = {
      ...fields,
      id: newId(),
      createdAt: at,
      updatedAt: at,
      imageRef: null,
      externalIds: [],
      source: 'manual',
      sourceLicence: null,
      refreshedAt: null,
    };
    const write = { changes: [change('title', null, title)] };
    return [{ reply: accept('saved', [{ entity: 'title', record: title }]), write }];
  });
}
