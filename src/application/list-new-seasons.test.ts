import { expect, test } from 'vitest';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { listNewSeasons } from './list-new-seasons.ts';
import type { Seasons } from './ports/seasons.ts';

const season = { number: 2, name: null, episodeCount: 6, premieredOn: '2027-01-01' };

async function seasonsOf(premieredOn: string | null) {
  const owned = createTestLibrary();
  const title = await owned.addTitle({ kind: 'series' });
  const asked: unknown[] = [];
  const seasons: Pick<Seasons, 'listNew'> = {
    listNew: async (filter) => {
      asked.push(filter);
      return { items: [{ title, season: { ...season, premieredOn } }], next: null };
    },
  };
  return { owned, seasons, asked };
}

test('asks for the new seasons of series that have not been dropped', async () => {
  const { owned, seasons, asked } = await seasonsOf(null);

  const found = await listNewSeasons({ ...owned.ports, seasons }, { limit: 50 });

  expect(asked).toEqual([{ includeDropped: false }]);
  expect(found).toMatchObject({ items: [{ isDue: false }], next: null });
});

test.for([
  ['Pacific/Auckland', false],
  ['America/Los_Angeles', true],
])('in %s a season of 1 January is still to come: %s', async ([timeZone, isDue]) => {
  const { owned, seasons } = await seasonsOf('2027-01-01');
  const now = () => new Date('2026-12-31T20:00:00Z');
  const ports = { ...owned.ports, seasons, now, timeZone: timeZone as string };

  const found = await listNewSeasons(ports, { limit: 50 });

  expect(found.items).toMatchObject([{ isDue }]);
});
