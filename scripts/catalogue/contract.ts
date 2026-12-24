import { describe, expect, test } from 'vitest';
import { CatalogueError, type CatalogueProvider } from '#application/ports/catalogue-provider.ts';
import type { TitleKind } from '#domain/title.ts';

/** An invented title, which each provider's test turns into what that provider holds. */
export type InventedRecord = {
  externalId: string;
  kind: TitleKind;
  name: string;
  year: number;
  genres: string[];
  originalLanguage: string;
  imdbId: string;
};

export const film: InventedRecord = {
  externalId: 'Q900001',
  kind: 'film',
  name: 'The Paper Lighthouse',
  year: 1987,
  genres: ['drama', 'mystery'],
  originalLanguage: 'ja',
  imdbId: 'tt9900001',
};

const series: InventedRecord = {
  externalId: 'Q900002',
  kind: 'series',
  name: 'Lighthouse Lane',
  year: 2004,
  genres: ['comedy'],
  originalLanguage: 'en',
  imdbId: 'tt9900002',
};

export type ProviderSetUp = (
  records: readonly InventedRecord[],
  state?: 'up' | 'down',
) => CatalogueProvider;

type Holdings = {
  /** Two or more, each with "lighthouse" in its name, of the kinds that the provider holds. */
  records: readonly [InventedRecord, ...InventedRecord[]];
  /** An ID of the provider's own form that it has no record for. */
  unknownId: string;
};

/** What every `CatalogueProvider` does, the in-memory one included. */
export function catalogueContract(
  setUp: ProviderSetUp,
  { records, unknownId }: Holdings = { records: [film, series], unknownId: 'Q999999' },
): void {
  const { signal } = new AbortController();
  const [first] = records;

  describe('search', () => {
    test('gives identity, kind, year, genres, language and external IDs', async () => {
      const provider = setUp(records);

      const found = await provider.search({ text: 'lighthouse' }, signal);

      expect(found.map(({ name }) => name)).toEqual(records.map(({ name }) => name));
      expect(found[0]).toMatchObject({
        externalId: first.externalId,
        source: provider.id,
        kind: first.kind,
        name: first.name,
        year: first.year,
        genres: first.genres,
        originalLanguage: first.originalLanguage,
      });
      expect(found[0]?.externalIds).toContainEqual({
        provider: provider.id,
        externalId: first.externalId,
      });
      expect(found[0]?.externalIds).toContainEqual({ provider: 'imdb', externalId: first.imdbId });
      expect(found[0]?.sourceLicence).toBeTruthy();
    });

    test.each(['film', 'series'] as const)('keeps to a %s when asked to', async (kind) => {
      const found = await setUp(records).search({ text: 'lighthouse', kind }, signal);

      expect(found.map(({ name }) => name)).toEqual(
        records.filter((record) => record.kind === kind).map(({ name }) => name),
      );
    });

    test('finds nothing when nothing matches, or nothing was asked', async () => {
      expect(await setUp([]).search({ text: 'lighthouse' }, signal)).toEqual([]);
      expect(await setUp(records).search({ text: '  ' }, signal)).toEqual([]);
    });
  });

  describe('getTitle', () => {
    test('gives the title that search found', async () => {
      const found = await setUp(records).getTitle(first.externalId, signal);

      expect(found).toMatchObject({
        externalId: first.externalId,
        name: first.name,
        year: first.year,
        alternativeNames: [],
        seasons: [],
      });
    });

    test('gives null for an ID it does not have, or could never have', async () => {
      const provider = setUp(records);

      expect(await provider.getTitle(unknownId, signal)).toBeNull();
      expect(await provider.getTitle('nonsense } ?', signal)).toBeNull();
    });
  });

  describe('failure', () => {
    test('is a CatalogueError that names the provider', async () => {
      const provider = setUp(records, 'down');

      // One at a time, so that neither rejects with nothing yet waiting for it.
      for (const call of [
        () => provider.search({ text: 'lighthouse' }, signal),
        () => provider.getTitle(first.externalId, signal),
      ]) {
        const error = await call().catch((thrown: unknown) => thrown);
        expect(error).toBeInstanceOf(CatalogueError);
        expect(error).toMatchObject({ provider: provider.id, reason: 'unavailable' });
      }
    });

    test('is not what an aborted call gives', async () => {
      const reason = new Error('No longer wanted');

      const call = setUp(records).search({ text: 'lighthouse' }, AbortSignal.abort(reason));

      await expect(call).rejects.toBe(reason);
    });
  });
}
