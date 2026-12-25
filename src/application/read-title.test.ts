import { expect, test } from 'vitest';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { readTitle } from './read-title.ts';

const season = { number: 1, name: null, episodeCount: 6, premieredOn: null, isNew: false };

test('gives the entry of a series with its seasons and credits', async () => {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle({ kind: 'series' });
  const ports = { library: owned.ports.library, seasons: { findSeasons: async () => [season] } };

  const read = await readTitle(ports, id);

  expect(read).toMatchObject({ title: { id }, seasons: [season] });
  // Whoever gave the seasons is credited, though the title was typed by hand.
  expect(read?.credits).toMatchObject([{ source: 'tvmaze', licence: 'CC-BY-SA-4.0' }]);
  expect(read?.viewings).toEqual([]);
});

test('does not look for the seasons of a film', async () => {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle();
  const seasons = {
    findSeasons: async () => {
      throw new Error('A film has no seasons');
    },
  };

  expect(await readTitle({ library: owned.ports.library, seasons }, id)).toMatchObject({
    seasons: [],
  });
});

test('gives null for a title that is not there', async () => {
  const { ports, seasons } = createTestLibrary();
  const nobody = '01a2a558-f400-7001-8000-ffffffffffff';

  expect(await readTitle({ library: ports.library, seasons }, nobody)).toBeNull();
});
