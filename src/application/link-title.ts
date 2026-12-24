import type { Actor } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { MAX_NAMES_IN_SET } from '#domain/record.ts';
import { MAX_ALTERNATIVE_NAMES, MAX_EXTERNAL_IDS, type Title, titleSchema } from '#domain/title.ts';
import { askCatalogue, type CatalogueAnswer } from './ask-catalogue.ts';
import { combinedSource, sourcesOf } from './credits.ts';
import { imdbIdsDisagree } from './imdb-disagreement.ts';
import type { CatalogueProvider, CatalogueTitle } from './ports/catalogue-provider.ts';
import type { Library } from './ports/library.ts';
import type { NewId } from './ports/new-id.ts';

export type LinkRequest = {
  titleId: string;
  /** The record's ID at the catalogue that is asked. */
  externalId: string;
  actor: Actor;
  clientName: string | null;
};

export type LinkResult =
  | { ok: true; title: Title }
  | {
      ok: false;
      problem: 'no_title' | 'no_record' | 'already_linked' | 'kind_differs' | 'imdb_differs';
    }
  /** The title changed while the catalogue was asked. This is what there is of it now. */
  | { ok: false; problem: 'conflict'; current: LibraryRecord[] }
  /** Another title has one of the record's IDs, so this one is probably already there. */
  | { ok: false; problem: 'held_by_another'; titleId: string }
  | Extract<CatalogueAnswer<never>, { ok: false }>;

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
function merged(title: Title, record: CatalogueTitle, now: Date): Title | null {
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

/** Links a title that the owner entered by hand to a catalogue record. */
export async function linkTitle(
  deps: { library: Library; catalogue: CatalogueProvider; newId: NewId; now: () => Date },
  { titleId, externalId, actor, clientName }: LinkRequest,
  signal: AbortSignal,
): Promise<LinkResult> {
  const { library, catalogue, newId } = deps;
  const [entry] = await library.findEntries([titleId]);
  if (!entry) return { ok: false, problem: 'no_title' };
  const { title } = entry;
  const linked = title.externalIds.filter(({ provider }) => provider === catalogue.id);
  const isSameRecord = linked.some((id) => id.externalId === externalId);
  if (linked.length && !isSameRecord) return { ok: false, problem: 'already_linked' };
  // Sent again, the request has nothing left to do. A catalogue may have given the ID of
  // another without that one having been asked, and then it still is.
  if (isSameRecord && sourcesOf(title.source).includes(catalogue.id)) return { ok: true, title };

  const answer = await askCatalogue(() => catalogue.getTitle(externalId, signal));
  if (!answer.ok) return answer;
  const record = answer.value;
  if (!record) return { ok: false, problem: 'no_record' };
  // A wrong match, and viewings would no longer fit a title of the other kind.
  if (record.kind !== title.kind) return { ok: false, problem: 'kind_differs' };
  if (imdbIdsDisagree(title.externalIds, record.externalIds)) {
    return { ok: false, problem: 'imdb_differs' };
  }

  const holders = await library.findEntriesByExternalId(record.externalIds);
  const holder = holders.find((found) => found && found.title.id !== title.id);
  if (holder) return { ok: false, problem: 'held_by_another', titleId: holder.title.id };

  const now = deps.now();
  const after = merged(title, record, now);
  // The title was read from the library, so what the domain refuses came from the record.
  if (!after) {
    return {
      ok: false,
      problem: 'provider_failed',
      provider: catalogue.id,
      reason: 'bad_response',
    };
  }
  const saved = await library.save([
    {
      changes: [
        {
          id: newId(),
          actor,
          clientName,
          operation: 'link_title',
          createdAt: now,
          entity: 'title',
          before: title,
          after,
        },
      ],
    },
  ]);
  if (saved.outcome !== 'done') throw new Error('Only a request with a key is ever repeated');
  const current = saved.results.flatMap((result) => (result.saved ? [] : result.current));
  const isSaved = saved.results.every((result) => result.saved);
  return isSaved ? { ok: true, title: after } : { ok: false, problem: 'conflict', current };
}
