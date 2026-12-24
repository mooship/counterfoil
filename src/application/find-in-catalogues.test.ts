import { expect, test } from 'vitest';
import { findInCatalogues } from './find-in-catalogues.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { linkTitle } from './link-title.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';

const { signal } = new AbortController();

const film = (externalId: string, name: string): CatalogueTitle => ({
  externalId,
  kind: 'film',
  name,
  originalName: null,
  alternativeNames: [],
  year: 1987,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: null,
  overview: null,
  imageRef: null,
  seasons: [],
  genres: [],
  externalIds: [{ provider: 'wikidata', externalId }],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
});
const catalogue = createInMemoryCatalogue([
  film('Q900001', 'Paper Lighthouse'),
  film('Q900002', 'Paper Harbour'),
]);

test('says which matches the library has, and what became of them', async () => {
  const { ports, addTitle, update } = createTestLibrary();
  const { id: titleId } = await addTitle({ name: 'My lighthouse film' });
  const request = { titleId, externalId: 'Q900001', actor: 'owner', clientName: null } as const;
  await linkTitle({ ...ports, catalogue }, request, signal);
  const find = async () => {
    const { matches } = await findInCatalogues(
      { ...ports, catalogues: [catalogue] },
      { text: 'paper' },
      signal,
    );
    return matches.map(({ name, held }) => [name, held]);
  };

  expect(await find()).toEqual([
    ['Paper Lighthouse', { titleId, status: null }],
    ['Paper Harbour', null],
  ]);

  await update([{ titleId, status: 'want' }]);

  expect((await find())[0]).toEqual(['Paper Lighthouse', { titleId, status: 'want' }]);
});

test('asks the library nothing when there are no matches, and names the catalogue that failed', async () => {
  const library = {
    findEntriesByExternalId: () => Promise.reject(new Error('It was asked')),
  };
  const catalogues = [createInMemoryCatalogue([], { isDown: true })];

  expect(await findInCatalogues({ catalogues, library }, { text: 'paper' }, signal)).toEqual({
    matches: [],
    failures: [{ provider: 'wikidata', reason: 'unavailable' }],
  });
});
