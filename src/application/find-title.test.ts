import { expect, test } from 'vitest';
import { findTitle } from './find-title.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { linkTitle } from './link-title.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';

const { signal } = new AbortController();
const owner = { actor: 'owner', clientId: null, clientName: null } as const;

const film = (externalId: string, name: string, year = 1987): CatalogueTitle => ({
  externalId,
  kind: 'film',
  name,
  originalName: null,
  alternativeNames: [],
  year,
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

const catalogues = {
  wikidata: createInMemoryCatalogue([
    film('Q900001', 'Lantern', 1960),
    film('Q900002', 'Lantern', 1987),
    film('Q900003', 'Lantern Harbour'),
  ]),
  tvmaze: createInMemoryCatalogue([], { id: 'tvmaze' }),
};

async function library() {
  const owned = createTestLibrary();
  const ports = { ...owned.ports, catalogues };
  const find = (text: string, kind?: 'film' | 'series') =>
    findTitle(ports, { text, ...(kind && { kind }) }, signal);
  return { ...owned, ports, find };
}

const shown = ({ candidates }: Awaited<ReturnType<typeof findTitle>>) =>
  candidates.map(({ name, year, titleId, status }) => [name, year, titleId, status]);

test('gives the library first, with the exact name ahead of a longer one', async () => {
  const { find, addTitle, update } = await library();
  const { id: exact } = await addTitle({ name: 'Lantern', year: 2019 });
  const { id: longer } = await addTitle({ name: 'The Red Lantern', year: 2001 });
  // The newer stub comes first in a list of stubs.
  await update([{ titleId: exact, status: 'want' }]);
  await update([{ titleId: longer, status: 'watched' }]);

  expect(shown(await find('lantern'))).toEqual([
    ['Lantern', 2019, exact, 'want'],
    ['The Red Lantern', 2001, longer, 'watched'],
    ['Lantern', 1960, null, null],
    ['Lantern', 1987, null, null],
    ['Lantern Harbour', 1987, null, null],
  ]);
});

test('finds a title that has no stub, as one that was only suggested', async () => {
  const { find, addTitle } = await library();
  const { id } = await addTitle({ name: 'Lantern', year: 2019 });

  expect(shown(await find('Lantern'))[0]).toEqual(['Lantern', 2019, id, null]);
});

test('a catalogue match that the library has is given its ID, and is not listed twice', async () => {
  const { ports, find, addTitle } = await library();
  const { id: found } = await addTitle({ name: 'Lantern', year: 1960 });
  const { id: renamed } = await addTitle({ name: 'My harbour film' });
  for (const [titleId, externalId] of [
    [found, 'Q900001'],
    [renamed, 'Q900003'],
  ] as const)
    await linkTitle(ports, { titleId, provider: 'wikidata', externalId }, owner, signal);

  expect(shown(await find('lantern'))).toEqual([
    ['Lantern', 1960, found, null],
    ['Lantern Harbour', 1987, renamed, null],
    ['Lantern', 1987, null, null],
  ]);
});

test('leaves out what matches only by a reaction, and what is of the other kind', async () => {
  const { find, addTitle, update } = await library();
  const { id } = await addTitle({ name: 'Paper Boats' });
  await update([{ titleId: id, status: 'watched', reaction: 'That lantern!' }]);
  await addTitle({ name: 'Lantern', kind: 'series' });

  expect((await find('lantern', 'film')).candidates.map(({ titleId }) => titleId)).toEqual([
    null,
    null,
    null,
  ]);
});

test('still gives the library when a catalogue fails, and names it', async () => {
  const { ports, addTitle } = await library();
  await addTitle({ name: 'Lantern' });
  const down = {
    wikidata: createInMemoryCatalogue([], { isDown: true }),
    tvmaze: catalogues.tvmaze,
  };

  const found = await findTitle({ ...ports, catalogues: down }, { text: 'lantern' }, signal);

  expect(found.candidates).toHaveLength(1);
  expect(found.failures).toEqual([{ provider: 'wikidata', reason: 'unavailable' }]);
});
