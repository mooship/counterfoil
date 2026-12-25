import { expect, test } from 'vitest';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { readTitle } from './read-title.ts';

const season = { number: 1, name: null, episodeCount: 6, premieredOn: null, isNew: false };

test('gives the entry of a series with its seasons and credits', async () => {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle({ kind: 'series' });
  const ports = { ...owned.ports, seasons: { findSeasons: async () => [season] } };

  const read = await readTitle(ports, id);

  expect(read).toMatchObject({ title: { id }, seasons: [{ ...season, isDue: false }] });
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

  expect(await readTitle({ ...owned.ports, seasons }, id)).toMatchObject({
    seasons: [],
  });
});

test('gives null for a title that is not there', async () => {
  const { ports, seasons } = createTestLibrary();
  const nobody = '01a2a558-f400-7001-8000-ffffffffffff';

  expect(await readTitle({ ...ports, seasons }, nobody)).toBeNull();
});

test.for([
  ['watching', true],
  ['dropped', false],
] as const)('a series that is %s has a new season marked: %s', async ([status, isNew]) => {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle({ kind: 'series' });
  const library = {
    findEntries: async (ids: readonly string[]) => {
      const entries = await owned.ports.library.findEntries(ids);
      return entries.map(
        (each) => each && { ...each, stub: each.stub && { ...each.stub, status } },
      );
    },
  };
  const seasons = { findSeasons: async () => [{ ...season, isNew: true }] };

  const read = await readTitle({ ...owned.ports, library, seasons }, id);

  expect(read?.seasons).toMatchObject([{ isNew }]);
});

test.for([
  ['Pacific/Auckland', false],
  ['America/Los_Angeles', true],
])('in %s a season of 1 January is still to come: %s', async ([timeZone, isDue]) => {
  const owned = createTestLibrary();
  const { id } = await owned.addTitle({ kind: 'series' });
  const seasons = { findSeasons: async () => [{ ...season, premieredOn: '2027-01-01' }] };
  const now = () => new Date('2026-12-31T20:00:00Z');

  const read = await readTitle({ ...owned.ports, seasons, now, timeZone: timeZone as string }, id);

  expect(read?.seasons).toMatchObject([{ isDue }]);
});
