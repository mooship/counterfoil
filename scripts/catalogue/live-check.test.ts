import { expect, test } from 'vitest';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import type { CatalogueTitle } from '#application/ports/catalogue-provider.ts';
import { liveProblems } from './live-check.ts';

const { signal } = new AbortController();

const titleNamed = (name: string, kind: 'film' | 'series', externalId: string): CatalogueTitle => ({
  externalId,
  kind,
  name,
  originalName: null,
  alternativeNames: [],
  year: 2000,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: 'en',
  overview: null,
  imageRef: null,
  seasons: [],
  genres: ['drama'],
  externalIds: [{ provider: 'imdb', externalId: 'tt9900001' }],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
});

test('a provider that answers as expected has no problems', async () => {
  const provider = createInMemoryCatalogue([
    titleNamed('Metropolis', 'film', 'Q1'),
    titleNamed('Twin Peaks', 'series', 'Q2'),
  ]);

  expect(await liveProblems(provider, signal)).toEqual([]);
});

test('says what is missing or lost', async () => {
  const bare = { ...titleNamed('Metropolis', 'film', 'Q1'), genres: [], externalIds: [] };
  const provider = createInMemoryCatalogue([bare]);

  expect(await liveProblems({ ...provider, getTitle: async () => null }, signal)).toEqual([
    'wikidata, a film: no genres',
    'wikidata, a film: no IMDb ID',
    'wikidata, a film: the title found could not be looked up',
    'wikidata, a series: search found nothing with a year and a language',
  ]);
});

test('says when the provider fails', async () => {
  const provider = createInMemoryCatalogue([], { isDown: true });

  expect(await liveProblems(provider, signal)).toEqual([
    'wikidata, a film: wikidata: unavailable',
    'wikidata, a series: wikidata: unavailable',
  ]);
});

const show = {
  ...titleNamed('Twin Peaks', 'series', '2'),
  overview: 'A town.',
  seasons: [{ number: 1, name: null, episodeCount: 8, premieredOn: '1990-04-08' }],
  source: 'tvmaze' as const,
};

test('asks TVmaze only about series', async () => {
  const provider = createInMemoryCatalogue([show], { id: 'tvmaze' });

  expect(await liveProblems(provider, signal)).toEqual([]);
});

test('says when TVmaze loses a summary or the seasons', async () => {
  const bare = { ...show, overview: null, seasons: [] };
  const provider = createInMemoryCatalogue([bare], { id: 'tvmaze' });

  expect(await liveProblems(provider, signal)).toEqual([
    'tvmaze, a series: no summary',
    'tvmaze, a series: no seasons',
  ]);
});
