import { z } from 'zod';
import { listNewSeasons } from '#application/list-new-seasons.ts';
import { cursorText } from '#domain/page.ts';
import { seasonSchema } from '#domain/season.ts';
import { FIRST_AIRING, LOCAL_DATE, titleRefFields } from './fields.ts';
import { cursorInput, moreText, nextSchema } from './page.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const input = z.strictObject({
  includeDropped: z.boolean().default(false).describe('Also series that the owner dropped.'),
  ...cursorInput,
});

const season = seasonSchema.shape;
const { titleId, name, year } = titleRefFields;

const output = z.object({
  items: z.array(
    z.object({
      ...{ titleId, name, year },
      seasonNumber: season.number,
      seasonName: season.name,
      episodeCount: season.episodeCount,
      premieredOn: season.premieredOn.describe(FIRST_AIRING),
      localDate: z.iso.date().nullable().describe(LOCAL_DATE),
      isDue: z.boolean().describe('The date it goes by is later than today.'),
    }),
  ),
  next: nextSchema,
});

export const listNewSeasonsTool = defineTool({
  name: 'list_new_seasons',
  title: 'List new seasons',
  description: [
    "A season's premieredOn is its first airing anywhere, which may not be when it can be seen where the owner is. If they set a localDate, that one decides.",
    'Lists seasons that premiered, or were announced, after the owner last watched the series, newest first. If no date is known for that, it lists what premiered in the last 12 months or is still to come. For a series that is watching, watched or paused with no viewing of it, it lists what came after the day it was first recorded as such. Use it when the owner asks what is new in what they follow.',
    'It covers only series in the library, as their seasons were when last asked for. It does not search for new series.',
    'The seasons of a series come soon after it is added, and series that may still get more are asked about weekly, or near it. Dropped series are not asked about again, so includeDropped shows only what was known of them before.',
  ].join('\n'),
  scope: 'library:read',
  input,
  output,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  async run(ports, asked) {
    return withinSize(asked.limit, 1, async (limit) => {
      const found = await listNewSeasons(ports, { ...asked, limit });
      const next = cursorText(found.next);
      const items = found.items.map(({ title, season, isDue }) => {
        const { id: titleId, name, year } = title;
        const { number: seasonNumber, name: seasonName, episodeCount, premieredOn } = season;
        const { localDate } = season;
        const what = { seasonNumber, seasonName, episodeCount, premieredOn, localDate };
        return { titleId, name, year, ...what, isDue };
      });
      const lines = items.map(({ titleId, name, year, seasonNumber, isDue, ...rest }) => {
        const { premieredOn: firstAiredAnywhere, localDate } = rest;
        const local = localDate !== null && { localDate };
        return {
          ...{ titleId, name, year, season: seasonNumber, firstAiredAnywhere },
          ...local,
          isDue,
        };
      });
      const heading = `New seasons: ${items.length}.${moreText(next)}`;
      return { ok: true as const, structured: { items, next }, text: dataText(heading, lines) };
    });
  },
});
