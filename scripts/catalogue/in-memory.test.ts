import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { catalogueContract, type InventedRecord } from './contract.ts';

function titleOf({ imdbId, ...record }: InventedRecord) {
  return {
    ...record,
    originalName: null,
    alternativeNames: [],
    endYear: null,
    runtimeMinutes: null,
    overview: null,
    imageRef: null,
    seasons: [],
    externalIds: [
      { provider: 'imdb', externalId: imdbId },
      { provider: 'wikidata', externalId: record.externalId },
    ],
    source: 'wikidata' as const,
    sourceLicence: 'CC0-1.0',
  };
}

catalogueContract((records, state) =>
  createInMemoryCatalogue(records.map(titleOf), { isDown: state === 'down' }),
);
