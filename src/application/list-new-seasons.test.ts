import { expect, test } from 'vitest';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { listNewSeasons } from './list-new-seasons.ts';
import type { Seasons } from './ports/seasons.ts';

const season = {
  number: 2,
  name: null,
  episodeCount: 6,
  premieredOn: '2027-01-01',
  localDate: null,
};
const next = { sortedBy: '2027-01-01', id: '01a2a558-f400-7001-8000-000000000001' };

async function seasonsOf(premieredOn: string | null) {
  const owned = createTestLibrary();
  const title = await owned.addTitle({ kind: 'series' });
  const asked: unknown[] = [];
  const seasons: Pick<Seasons, 'listNew'> = {
    listNew: async (filter, page) => {
      asked.push(filter, page);
      return { items: [{ title, colour: 3, season: { ...season, premieredOn } }], next };
    },
  };
  return { owned, seasons, asked };
}

test('leaves out dropped series unless they are asked for', async () => {
  const { owned, seasons, asked } = await seasonsOf(null);
  const ports = { ...owned.ports, seasons };

  const found = await listNewSeasons(ports, { limit: 50 });
  await listNewSeasons(ports, { includeDropped: true, limit: 2 });

  expect(asked).toEqual([
    { includeDropped: false, today: '2026-12-24' },
    { limit: 50 },
    { includeDropped: true, today: '2026-12-24' },
    { limit: 2 },
  ]);
  expect(found).toMatchObject({ items: [{ colour: 3, isDue: false }], next });
});

test.for([
  ['Pacific/Auckland', false],
  ['America/Los_Angeles', true],
])('in %s a season of 1 January is still to come: %s', async ([timeZone, isDue]) => {
  const { owned, seasons } = await seasonsOf('2027-01-01');
  const now = () => new Date('2026-12-31T20:00:00Z');
  // The one chosen in the app, whatever the instance was set up with.
  await owned.ports.preferences.save({ timeZone: timeZone as string }, now());
  const ports = { ...owned.ports, seasons, now };

  const found = await listNewSeasons(ports, { limit: 50 });

  expect(found.items).toMatchObject([{ isDue }]);
});
