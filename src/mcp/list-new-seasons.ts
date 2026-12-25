import { z } from 'zod';
import { listNewSeasons } from '#application/list-new-seasons.ts';
import { cursorText, pageFields } from '#domain/page.ts';
import { seasonSchema } from '#domain/season.ts';
import { titleRefFields } from './fields.ts';
import { moreText, nextSchema } from './page.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const PAGE_SIZE = 20;

const input = z.strictObject({
  includeDropped: z.boolean().default(false).describe('Also series that the owner dropped.'),
  limit: pageFields.limit.unwrap().max(PAGE_SIZE).default(PAGE_SIZE),
  after: pageFields.after.describe('For the next page: `next` from the last answer, unchanged.'),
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
      premieredOn: season.premieredOn,
      isDue: z.boolean().describe('It premieres later than today.'),
    }),
  ),
  next: nextSchema,
});

export const listNewSeasonsTool = defineTool({
  name: 'list_new_seasons',
  title: 'List new seasons',
  description: [
    'Lists seasons that premiered, or were announced, after the owner last watched the series, newest first. Use it when the owner asks what is new in what they follow.',
    'It covers only series in the library, as their seasons were when last asked for, which is about weekly. It does not search for new series. Dropped series are left out unless asked for.',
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
    const found = await withinSize(asked.limit, (limit) =>
      listNewSeasons(ports, { ...asked, limit }),
    );
    const { items } = found;
    const next = cursorText(found.next);
    const heading = `New seasons: ${items.length}.${moreText(next)}`;
    return { ok: true, structured: { items, next }, text: dataText(heading, items) };
  },
});
