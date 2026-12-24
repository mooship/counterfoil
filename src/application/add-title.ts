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

/** Two titles may share a name, but not knowing a year does not make them different. */
function mayBeTheSame(one: Pick<Title, 'kind' | 'year'>, other: Pick<Title, 'kind' | 'year'>) {
  return (
    one.kind === other.kind && (one.year === null || other.year === null || one.year === other.year)
  );
}

/** Adds a title that no catalogue has, unless the library seems to have it already. */
export function addTitle(
  ports: WritePorts,
  input: AddTitle,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'add_title', input, sender };
  return answerRequest(ports, request, async ({ at, newId, change }) => {
    const { isDifferent, ...fields } = input;
    const matches = isDifferent ? [] : await ports.library.matchNames([fields.name]);
    const same = matches
      .flatMap(({ entries }) => entries)
      .filter(({ title }) => mayBeTheSame(title, fields))
      .map(({ title }) => ({ entity: 'title', record: title }) as const);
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
