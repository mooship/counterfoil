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

/** What every `CatalogueProvider` does, the in-memory one included. */
export function catalogueContract(setUp: ProviderSetUp): void {
  const { signal } = new AbortController();

  describe('search', () => {
    test('gives identity, kind, year, genres, language and external IDs', async () => {
      const provider = setUp([film, series]);

      const found = await provider.search({ text: 'lighthouse' }, signal);

      expect(found).toHaveLength(2);
      expect(found[0]).toMatchObject({
        externalId: film.externalId,
        source: provider.id,
        kind: 'film',
        name: film.name,
        year: 1987,
        genres: ['drama', 'mystery'],
        originalLanguage: 'ja',
      });
      expect(found[0]?.externalIds).toContainEqual({
        provider: provider.id,
        externalId: film.externalId,
      });
      expect(found[0]?.externalIds).toContainEqual({ provider: 'imdb', externalId: film.imdbId });
      expect(found[0]?.sourceLicence).toBeTruthy();
      expect(found[1]).toMatchObject({ kind: 'series', name: series.name });
    });

    test('keeps to the kind asked for', async () => {
      const found = await setUp([film, series]).search(
        { text: 'lighthouse', kind: 'series' },
        signal,
      );

      expect(found.map(({ name }) => name)).toEqual([series.name]);
    });

    test('finds nothing when nothing matches, or nothing was asked', async () => {
      expect(await setUp([]).search({ text: 'lighthouse' }, signal)).toEqual([]);
      expect(await setUp([film]).search({ text: '  ' }, signal)).toEqual([]);
    });
  });

  describe('getTitle', () => {
    test('gives the title that search found', async () => {
      const found = await setUp([film]).getTitle(film.externalId, signal);

      expect(found).toMatchObject({
        externalId: film.externalId,
        name: film.name,
        year: 1987,
        alternativeNames: [],
      });
    });

    test('gives null for an ID it does not have, or could never have', async () => {
      const provider = setUp([film]);

      expect(await provider.getTitle('Q999999', signal)).toBeNull();
      expect(await provider.getTitle('nonsense } ?', signal)).toBeNull();
    });
  });

  describe('failure', () => {
    test('is a CatalogueError that names the provider', async () => {
      const provider = setUp([film], 'down');

      for (const call of [
        provider.search({ text: 'lighthouse' }, signal),
        provider.getTitle(film.externalId, signal),
      ]) {
        const error = await call.catch((thrown: unknown) => thrown);
        expect(error).toBeInstanceOf(CatalogueError);
        expect(error).toMatchObject({ provider: provider.id, reason: 'unavailable' });
      }
    });

    test('is not what an aborted call gives', async () => {
      const reason = new Error('No longer wanted');

      const call = setUp([film]).search({ text: 'lighthouse' }, AbortSignal.abort(reason));

      await expect(call).rejects.toBe(reason);
    });
  });
}
