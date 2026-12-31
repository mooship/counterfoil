import type { LinkTitle } from '#domain/catalogue.ts';
import { MAX_NAMES_IN_SET } from '#domain/record.ts';
import {
  externalIdKey,
  MAX_ALTERNATIVE_NAMES,
  MAX_EXTERNAL_IDS,
  type Title,
  titleSchema,
} from '#domain/title.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { askCatalogue } from './ask-catalogue.ts';
import { combinedSource, PRECEDENCE, sourcesOf } from './credits.ts';
import { imdbIdsDisagree } from './imdb-disagreement.ts';
import type { Catalogues, CatalogueTitle } from './ports/catalogue-provider.ts';

export type CataloguePorts = WritePorts & { catalogues: Catalogues };

/** All that was there, and as much of what is new as there is room for. */
function withRoomFor<Value>(held: readonly Value[], added: readonly Value[], most: number) {
  return [...held, ...added.slice(0, most - held.length)];
}

/**
 * What the owner typed is never replaced. The catalogue fills what is empty, adds its
 * names to the other names and its IDs for providers that have none here, and says
 * where the data came from, which is all that it overwrites. A catalogue that filled
 * something before stays named beside this one, as its licence requires.
 */
export function merged(title: Title, record: CatalogueTitle, now: Date): Title | null {
  const originalName =
    title.originalName ?? (record.originalName === title.name ? null : record.originalName);
  const held = new Set([title.name, originalName, ...title.alternativeNames]);
  const names = new Set(
    [record.name, record.originalName, ...record.alternativeNames].filter(
      (name): name is string => name !== null && !held.has(name),
    ),
  );
  const providers = new Set(title.externalIds.map(({ provider }) => provider));
  const { data } = titleSchema.safeParse({
    ...title,
    originalName,
    alternativeNames: withRoomFor(title.alternativeNames, [...names], MAX_ALTERNATIVE_NAMES),
    year: title.year ?? record.year,
    endYear: title.endYear ?? record.endYear,
    runtimeMinutes: title.runtimeMinutes ?? record.runtimeMinutes,
    originalLanguage: title.originalLanguage ?? record.originalLanguage,
    overview: title.overview ?? record.overview,
    imageRef: title.imageRef ?? record.imageRef,
    genres: title.genres.length ? title.genres : record.genres.slice(0, MAX_NAMES_IN_SET),
    externalIds: withRoomFor(
      title.externalIds,
      record.externalIds
        .filter(({ provider }) => !providers.has(provider))
        // The ID at the catalogue that was asked goes in first.
        .sort((id) => (id.provider === record.source ? -1 : 0)),
      MAX_EXTERNAL_IDS,
    ),
    ...combinedSource([...sourcesOf(title.source), record.source]),
    refreshedAt: now,
    updatedAt: now,
  });
  return data ?? null;
}

/**
 * Links a title that the owner entered by hand to the records of one match, in one write. It
 * is all of them or nothing, as a title that has one is not offered the rest again.
 */
export function linkTitle(
  ports: CataloguePorts,
  input: LinkTitle,
  sender: Sender,
  signal: AbortSignal,
): Promise<RequestResult> {
  const { library } = ports;
  const { titleId } = input;
  const request = { operation: 'link_title', input, sender };
  return answerRequest(ports, request, async ({ at, change }) => {
    const [entry] = await library.findEntries([titleId]);
    if (!entry) return [{ reply: refuse('title_not_found') }];
    const { title } = entry;
    const own = new Set(title.externalIds.map(externalIdKey));
    const providers = new Set(title.externalIds.map(({ provider }) => provider));
    // As adding merges them, so that the same fact is believed of the same catalogue.
    const records = PRECEDENCE.flatMap((id) =>
      ('records' in input ? input.records : [input]).filter(({ provider }) => provider === id),
    );
    if (records.some((each) => providers.has(each.provider) && !own.has(externalIdKey(each)))) {
      return [{ reply: refuse('already_linked') }];
    }
    // A catalogue may have given the ID of another without that one having been asked, and
    // then it still is.
    const sources = sourcesOf(title.source);
    const unread = records.filter(
      (each) => !own.has(externalIdKey(each)) || !sources.includes(each.provider),
    );
    if (unread.length === 0) {
      return [{ reply: accept('unchanged', [{ entity: 'title', record: title }]) }];
    }

    const answers = await Promise.all(
      unread.map(({ provider, externalId }) =>
        askCatalogue(() => ports.catalogues[provider].getTitle(externalId, signal)),
      ),
    );
    if (answers.some(({ ok }) => !ok)) return [{ reply: refuse('catalogue_failed') }];
    const found = answers.flatMap((answer) => (answer.ok ? (answer.value ?? []) : []));
    if (found.length < unread.length) return [{ reply: refuse('record_not_found') }];
    // A wrong match, and viewings would no longer fit a title of the other kind.
    if (found.some((record) => record.kind !== title.kind)) {
      return [{ reply: refuse('kind_differs') }];
    }

    // Each catalogue's own ID goes in first, so that no other catalogue has the say on it.
    const added = unread.filter(({ provider }) => !providers.has(provider));
    let after: Title = {
      ...title,
      externalIds: withRoomFor(title.externalIds, added, MAX_EXTERNAL_IDS),
    };
    for (const record of found) {
      if (imdbIdsDisagree(after.externalIds, record.externalIds)) {
        return [{ reply: refuse('imdb_differs') }];
      }
      const next = merged(after, record, at);
      // The title was read from the library, so what the domain refuses came from the record.
      if (!next) return [{ reply: refuse('catalogue_failed') }];
      after = next;
    }

    const holders = await library.findEntriesByExternalId(
      found.flatMap(({ externalIds }) => externalIds),
    );
    const holder = holders.find((each) => each && each.title.id !== title.id);
    if (holder) {
      return [{ reply: refuse('held_by_another', [{ entity: 'title', record: holder.title }]) }];
    }

    const write = { changes: [change('title', title, after)] };
    return [{ reply: accept('saved', [{ entity: 'title', record: after }]), write }];
  });
}
