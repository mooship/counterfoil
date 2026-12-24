import type { Actor } from '#domain/change.ts';
import { type Title, titleSchema } from '#domain/title.ts';
import { askCatalogue, type CatalogueAnswer } from './ask-catalogue.ts';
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

type LinkResult =
  | { ok: true; title: Title }
  | {
      ok: false;
      problem: 'no_title' | 'no_record' | 'already_linked' | 'kind_differs' | 'conflict';
    }
  /** Another title has one of the record's IDs, so this one is probably already there. */
  | { ok: false; problem: 'held_by_another'; titleId: string }
  | Extract<CatalogueAnswer<never>, { ok: false }>;

/**
 * What the owner typed is never replaced. The catalogue fills what is empty, adds its
 * names to the other names and its IDs for providers that have none here, and says
 * where the data came from, which is all that it overwrites.
 */
function merged(title: Title, record: CatalogueTitle, now: Date): Title | null {
  const originalName =
    title.originalName ?? (record.originalName === title.name ? null : record.originalName);
  const names = new Set([
    ...title.alternativeNames,
    ...[record.name, record.originalName, ...record.alternativeNames].filter(
      (name) => name !== null && name !== title.name && name !== originalName,
    ),
  ]);
  const providers = new Set(title.externalIds.map(({ provider }) => provider));
  const { data } = titleSchema.safeParse({
    ...title,
    originalName,
    alternativeNames: [...names],
    year: title.year ?? record.year,
    endYear: title.endYear ?? record.endYear,
    runtimeMinutes: title.runtimeMinutes ?? record.runtimeMinutes,
    originalLanguage: title.originalLanguage ?? record.originalLanguage,
    overview: title.overview ?? record.overview,
    imageRef: title.imageRef ?? record.imageRef,
    genres: title.genres.length ? title.genres : record.genres,
    externalIds: [
      ...title.externalIds,
      ...record.externalIds.filter(({ provider }) => !providers.has(provider)),
    ],
    source: record.source,
    sourceLicence: record.sourceLicence,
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
  // Sent again, the request has nothing left to do.
  if (linked.some((id) => id.externalId === externalId)) return { ok: true, title };
  if (linked.length) return { ok: false, problem: 'already_linked' };

  const answer = await askCatalogue(() => catalogue.getTitle(externalId, signal));
  if (!answer.ok) return answer;
  const record = answer.value;
  if (!record) return { ok: false, problem: 'no_record' };
  // A wrong match, and viewings would no longer fit a title of the other kind.
  if (record.kind !== title.kind) return { ok: false, problem: 'kind_differs' };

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
  const isSaved = saved.outcome === 'done' && saved.results.every((result) => result.saved);
  return isSaved ? { ok: true, title: after } : { ok: false, problem: 'conflict' };
}
