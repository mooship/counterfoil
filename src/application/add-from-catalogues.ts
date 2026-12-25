import type { AddFromCatalogues } from '#domain/catalogue.ts';
import type { Title } from '#domain/title.ts';
import { sameTitles } from './add-title.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
} from './answer-request.ts';
import { askCatalogue } from './ask-catalogue.ts';
import { type CataloguePorts, merged } from './link-title.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';
import { grouped, mergedIds } from './same-title.ts';

/** The records as one title. Null if a catalogue said something that no title can hold. */
function titleFrom(
  [first, ...others]: readonly [CatalogueTitle, ...CatalogueTitle[]],
  { id, at }: { id: string; at: Date },
): Title | null {
  const start: Title = {
    id,
    createdAt: at,
    updatedAt: at,
    kind: first.kind,
    name: first.name,
    originalName: null,
    alternativeNames: [],
    year: null,
    endYear: null,
    runtimeMinutes: null,
    originalLanguage: null,
    overview: null,
    imageRef: null,
    genres: [],
    externalIds: mergedIds([first, ...others]),
    source: '',
    sourceLicence: null,
    refreshedAt: null,
  };
  return [first, ...others].reduce<Title | null>(
    (title, record) => title && merged(title, record, at),
    start,
  );
}

/**
 * Adds a match of a catalogue search, with all that the catalogues know of it, in one write.
 * A catalogue that fails, or whose record is not of this title after all, is named in the
 * reply, and the others are used. The title can be linked to it later.
 */
export function addFromCatalogues(
  ports: CataloguePorts,
  input: AddFromCatalogues,
  sender: Sender,
  signal: AbortSignal,
): Promise<RequestResult> {
  const { library, catalogues } = ports;
  const request = { operation: 'add_from_catalogues', input, sender };
  return answerRequest(ports, request, async ({ at, newId, change }) => {
    const answers = await Promise.all(
      input.records.map(({ provider, externalId }) =>
        askCatalogue(() => catalogues[provider].getTitle(externalId, signal)),
      ),
    );
    const found = answers.flatMap((answer) =>
      answer.ok && answer.value?.kind === input.kind ? [{ record: answer.value, rank: 0 }] : [],
    );
    const [group] = grouped(found);
    if (!group) {
      const code = answers.some(({ ok }) => !ok) ? 'catalogue_failed' : 'record_not_found';
      return [{ reply: refuse(code) }];
    }
    const [{ record: first }, ...others] = group;
    const title = titleFrom([first, ...others.map(({ record }) => record)], { id: newId(), at });
    if (!title) return [{ reply: refuse('catalogue_failed') }];

    const [holder] = (await library.findEntriesByExternalId(title.externalIds)).flatMap(
      (entry) => entry ?? [],
    );
    if (holder) {
      return [{ reply: refuse('held_by_another', [{ entity: 'title', record: holder.title }]) }];
    }
    const same = input.isDifferent ? [] : await sameTitles(library, title);
    if (same.length > 0) return [{ reply: refuse('title_exists', same) }];

    const used = group.map(({ record }) => record.source);
    const notSaved = input.records.flatMap(({ provider }) =>
      used.includes(provider) ? [] : provider,
    );
    const write = { changes: [change('title', null, title)] };
    return [{ reply: accept('saved', [{ entity: 'title', record: title }], { notSaved }), write }];
  });
}
