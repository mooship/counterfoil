import { expect, test } from 'vitest';
import { titleSchema } from '#domain/title.ts';
import { listNewSeasons } from './list-new-seasons.ts';
import type { Seasons } from './ports/seasons.ts';

const at = new Date(Date.UTC(2026, 11, 24, 23, 30));
const title = titleSchema.parse({
  id: '01a2a558-f400-7001-8000-000000000001',
  createdAt: at,
  updatedAt: at,
  kind: 'series',
  name: 'Paper Harbour',
  originalName: null,
  alternativeNames: [],
  year: 2020,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: null,
  overview: 'Private words of a catalogue',
  imageRef: null,
  genres: [],
  externalIds: [],
  source: 'tvmaze',
  sourceLicence: null,
  refreshedAt: null,
});
const season = (number: number, premieredOn: string | null) => ({
  title,
  season: { number, name: null, episodeCount: 8, premieredOn },
});

test.for([
  ['UTC', true],
  // It is the 25th there already.
  ['Pacific/Auckland', false],
])('says which of the new seasons are still to come, by the day in %s', async ([zone, isDue]) => {
  const asked: unknown[] = [];
  const next = { sortedBy: '2026-12-25', id: title.id };
  const seasons: Pick<Seasons, 'listNew'> = {
    async listNew(filter, page) {
      asked.push(filter, page);
      return { items: [season(2, '2026-12-25'), season(3, null)], next };
    },
  };

  const found = await listNewSeasons(
    { seasons, timeZone: String(zone), now: () => at },
    { includeDropped: true, limit: 2 },
  );

  expect(asked).toEqual([{ includeDropped: true }, { limit: 2, after: undefined }]);
  expect(found.next).toEqual(next);
  expect(found.items).toEqual([
    {
      titleId: title.id,
      name: 'Paper Harbour',
      year: 2020,
      seasonNumber: 2,
      seasonName: null,
      episodeCount: 8,
      premieredOn: '2026-12-25',
      isDue,
    },
    expect.objectContaining({ seasonNumber: 3, premieredOn: null, isDue: false }),
  ]);
});
