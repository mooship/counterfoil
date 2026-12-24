import { z } from 'zod';
import type { CatalogueCache } from '#application/ports/catalogue-cache.ts';
import type {
  CatalogueCandidate,
  CatalogueProvider,
  CatalogueTitle,
} from '#application/ports/catalogue-provider.ts';
import type { ProviderId } from '#domain/catalogue.ts';
import { titleSchema } from '#domain/title.ts';
import { isTvmazeImage } from './tvmaze-image.ts';

const SEARCH_SECONDS = 24 * 60 * 60;
const TITLE_SECONDS = 30 * SEARCH_SECONDS;
/** Raised when the shape of what is kept changes, so that nothing old is read. */
const VERSION = 1;

/** What a provider's answer must still be when it is read back. */
function schemasFor(provider: ProviderId) {
  const candidate = titleSchema
    .pick({
      kind: true,
      name: true,
      originalName: true,
      year: true,
      endYear: true,
      originalLanguage: true,
      genres: true,
      externalIds: true,
    })
    .extend({
      externalId: z.string(),
      source: z.literal(provider),
      sourceLicence: z.string(),
    }) satisfies z.ZodType<CatalogueCandidate>;
  const title = candidate.extend({
    ...titleSchema.pick({ alternativeNames: true, runtimeMinutes: true, overview: true }).shape,
    // Only TVmaze has images, and only its own host is trusted with them.
    imageRef: z.string().refine(isTvmazeImage).nullable(),
    seasons: z.array(
      z.object({
        number: z.int().positive(),
        name: z.string().nullable(),
        episodeCount: z.int().positive().nullable(),
        premieredOn: z.iso.date().nullable(),
      }),
    ),
  }) satisfies z.ZodType<CatalogueTitle>;
  return { search: z.array(candidate), title };
}

/** A digest, so that no search text is ever part of an address. */
async function keyOf(question: readonly unknown[]): Promise<string> {
  const text = new TextEncoder().encode(JSON.stringify([VERSION, ...question]));
  const digest = await crypto.subtle.digest('SHA-256', text);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A provider that keeps searches for a day and titles for 30 days. Failures and missing
 * titles are not kept, and a cache that fails is passed over.
 */
export function withCache(provider: CatalogueProvider, cache: CatalogueCache): CatalogueProvider {
  const schemas = schemasFor(provider.id);

  async function remembered<Schema extends z.ZodType>(
    question: readonly unknown[],
    schema: Schema,
    seconds: number,
    signal: AbortSignal,
    ask: () => Promise<z.output<Schema> | null>,
  ): Promise<z.output<Schema> | null> {
    signal.throwIfAborted();
    const key = await keyOf([provider.id, ...question]);
    const kept = schema.safeParse(await cache.read(key).catch(() => undefined));
    signal.throwIfAborted();
    if (kept.success) return kept.data;
    const answer = await ask();
    if (answer !== null) await cache.write(key, answer, seconds).catch(() => {});
    return answer;
  }

  return {
    id: provider.id,
    async search(query, signal) {
      const found = await remembered(
        ['search', query.kind ?? null, query.text],
        schemas.search,
        SEARCH_SECONDS,
        signal,
        () => provider.search(query, signal),
      );
      return found ?? [];
    },
    getTitle(externalId, signal) {
      return remembered(['title', externalId], schemas.title, TITLE_SECONDS, signal, () =>
        provider.getTitle(externalId, signal),
      );
    },
  };
}
