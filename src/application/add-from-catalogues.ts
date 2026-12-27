import type { AddFromCatalogues } from '#domain/catalogue.ts';
import { externalIdKey, type Title } from '#domain/title.ts';
import { sameTitles } from './add-title.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
} from './answer-request.ts';
import { askCatalogue } from './ask-catalogue.ts';
import { sourcesOf } from './credits.ts';
import { imdbIdsDisagree } from './imdb-disagreement.ts';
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
 * A title that was saved without its Wikidata record, with that record filled in. Null unless
 * it is certainly the one: they share an ID and are of one kind, their IMDb IDs do not
 * disagree, and no other title holds any ID of either.
 */
function withLaterRecord(
  [holder, ...others]: readonly Title[],
  record: CatalogueTitle | undefined,
  at: Date,
): { before: Title; after: Title } | null {
  if (!holder || !record || others.some(({ id }) => id !== holder.id)) return null;
  const held = new Set(holder.externalIds.map(externalIdKey));
  const isCertain =
    !sourcesOf(holder.source).includes('wikidata') &&
    record.kind === holder.kind &&
    record.externalIds.some((id) => held.has(externalIdKey(id))) &&
    !imdbIdsDisagree(holder.externalIds, record.externalIds) &&
    // Another Wikidata ID would be another item.
    holder.externalIds.every(
      ({ provider, externalId }) => provider !== 'wikidata' || externalId === record.externalId,
    );
  const after = isCertain ? merged(holder, record, at) : null;
  return after && { before: holder, after };
}

/**
 * Adds a match of a catalogue search, with all that the catalogues know of it, in one write.
 * A catalogue that fails, or whose record is not of this title after all, is named in the
 * reply, and the others are used.
 *
 * A match that the library holds from before Wikidata answered gets its Wikidata record
 * now, and no second title is added.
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

    const wikidata = group.find(({ record }) => record.source === 'wikidata')?.record;
    const ids = [...title.externalIds, ...(wikidata?.externalIds ?? [])];
    const holders = (await library.findEntriesByExternalId(ids)).flatMap(
      (entry) => entry?.title ?? [],
    );
    const [holder] = holders;
    if (holder) {
      const later = withLaterRecord(holders, wikidata, at);
      if (!later) {
        return [{ reply: refuse('held_by_another', [{ entity: 'title', record: holder }]) }];
      }
      const has = new Set(later.after.externalIds.map(externalIdKey));
      const notSaved = input.records.flatMap((record) =>
        has.has(externalIdKey(record)) ? [] : record.provider,
      );
      const records = [{ entity: 'title', record: later.after }] as const;
      const write = { changes: [change('title', later.before, later.after)] };
      return [{ reply: accept('saved', records, { notSaved }), write }];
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
