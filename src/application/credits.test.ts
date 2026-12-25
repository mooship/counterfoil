import { expect, test } from 'vitest';
import { catalogueCredits, combinedSource, creditsOf } from './credits.ts';

const externalIds = [
  { provider: 'imdb', externalId: 'tt9900001' },
  { provider: 'tvmaze', externalId: '900001' },
  { provider: 'wikidata', externalId: 'Q900001' },
];

test('names every source of a title, with its licence, in one order', () => {
  expect(combinedSource(['tvmaze', 'wikidata', 'tvmaze'])).toEqual({
    source: 'wikidata+tvmaze',
    sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
  });
});

test('gives each source of a title its credit and a link to the record', () => {
  expect(creditsOf({ source: 'wikidata+tvmaze', externalIds })).toEqual([
    {
      source: 'wikidata',
      name: 'Wikidata',
      licence: 'CC0-1.0',
      licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      url: 'https://www.wikidata.org/wiki/Q900001',
    },
    {
      source: 'tvmaze',
      name: 'TVmaze',
      licence: 'CC-BY-SA-4.0',
      licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      url: 'https://www.tvmaze.com/shows/900001',
    },
  ]);
});

test('credits no source for what only it has an ID for', () => {
  expect(creditsOf({ source: 'wikidata', externalIds }).map(({ source }) => source)).toEqual([
    'wikidata',
  ]);
  expect(creditsOf({ source: 'manual', externalIds })).toEqual([]);
});

test("links to the source's front page when the title has no ID there", () => {
  expect(creditsOf({ source: 'tvmaze', externalIds: [] })[0]?.url).toBe('https://www.tvmaze.com/');
});

test('credits every catalogue with its licence and its front page', () => {
  expect(catalogueCredits.map(({ name, licence, url }) => [name, licence, url])).toEqual([
    ['Wikidata', 'CC0-1.0', 'https://www.wikidata.org/'],
    ['TVmaze', 'CC-BY-SA-4.0', 'https://www.tvmaze.com/'],
  ]);
});
