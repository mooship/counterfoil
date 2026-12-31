import { z } from 'zod';
import { searchLibrary } from '#application/search-library.ts';
import { cursorText } from '#domain/page.ts';
import { reasonSchema } from '#domain/reasons.ts';
import { stubSchema } from '#domain/stub.ts';
import { listStubsSchema } from '#domain/stub-filter.ts';
import { LIST_TEXT_LIMIT } from '#domain/taste-profile.ts';
import { titleSchema } from '#domain/title.ts';
import { datePrecisionSchema } from '#domain/viewing-date.ts';
import { brief, dayOf } from './brief.ts';
import { REASONS, UP_TO_DATE } from './fields.ts';
import { cursorInput, moreText, nextSchema } from './page.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const filters = listStubsSchema.shape;

const input = listStubsSchema.extend({
  text: filters.text.describe(
    'Words that must all be in the names, reactions or tags of a title. The last may be unfinished.',
  ),
  minRating: filters.minRating.describe('Leaves out titles that the owner has not rated.'),
  maxRating: filters.maxRating.describe('Leaves out titles that the owner has not rated.'),
  genre: filters.genre.describe('One genre, written as in the results, such as "drama".'),
  tag: filters.tag.describe("One of the owner's tags, written as in the results."),
  reason: filters.reason.describe(
    'One reason that the owner gave for the title as a whole. Reasons of viewings are not searched.',
  ),
  language: filters.language.describe('The original language as an ISO 639 code, such as "ja".'),
  watchedFrom: filters.watchedFrom.describe(
    'Finds titles with any viewing on or after this day. One known only by month or year counts as on the first day of it, and one without a date is never found.',
  ),
  watchedTo: filters.watchedTo.describe('The same, on or before this day.'),
  isUpToDate: filters.isUpToDate.describe(
    `True finds only these: ${UP_TO_DATE} False leaves them out.`,
  ),
  // A page of 20 took 8 ms of CPU time on a Mac and 50 took 16, and the free plan allows 10.
  ...cursorInput,
});

const foundSchema = titleSchema
  .pick({
    kind: true,
    name: true,
    originalName: true,
    year: true,
    genres: true,
    originalLanguage: true,
  })
  .extend(
    stubSchema.pick({ titleId: true, status: true, rating: true, tags: true, whereWatched: true })
      .shape,
  )
  .extend({
    reasons: z.array(reasonSchema).describe(`${REASONS} Of the title as a whole.`),
    // To give what was said of a viewing as well took a page of 50 from 620 rows read to 1,058.
    reaction: z
      .string()
      .max(LIST_TEXT_LIMIT)
      .nullable()
      .describe(
        'Of the title as a whole. Null does not mean that nothing was said of a viewing or season.',
      ),
    isReactionCut: z.boolean().describe('Whether the owner wrote more than is given here.'),
    lastWatchedOn: z.iso
      .date()
      .nullable()
      .describe('The newest viewing, so it can be after the days that were asked for.'),
    lastWatchedPrecision: datePrecisionSchema.describe(
      'How much of lastWatchedOn is known. For "month" or "year", the rest of it means nothing.',
    ),
    isUpToDate: z.boolean().describe(UP_TO_DATE),
  });

const output = z.object({
  items: z.array(foundSchema),
  next: nextSchema,
});

type Found = Awaited<ReturnType<typeof searchLibrary>>['items'];

function textOf(items: Found, next: string | null): string {
  if (items.length === 0) return 'Nothing in the library fits.';
  const count = items.length === 1 ? '1 title.' : `${items.length} titles.`;
  const lines = items.map((item) => {
    const { titleId, name, year, kind, status, rating, reaction } = item;
    const lastWatchedOn = dayOf(item.lastWatchedOn, item.lastWatchedPrecision);
    const why = item.reasons.length > 0 && { reasons: item.reasons };
    const said = { rating, ...why, reaction: brief(reaction), lastWatchedOn };
    const upToDate = item.isUpToDate && { isUpToDate: true };
    return { titleId, name, year, kind, status, ...said, ...upToDate };
  });
  return dataText(`${count} get_stub gives all of one.${moreText(next)}`, lines);
}

export const searchLibraryTool = defineTool({
  name: 'search_library',
  title: 'Search the library',
  description: [
    "Searches the owner's stubs. A stub is the owner's record of one film or series that they have watched, are watching, paused, dropped or want to watch. Without filters it lists all of them. One or two distinctive words, with `kind`, work best. Plots are not searched.",
    'Results are titles, not viewings, by newest viewing, then those with no dated viewing. With `statuses` as want alone, they are the watchlist in the order the owner has it instead. With no other filter, the first is next up. If `next` is not null there are more, so do not count or say "all" from one page.',
    'Null means that nothing is recorded: say so, and never guess. A null `rating` or `reaction` means none for the title as a whole, and says nothing of its viewings or seasons. If you cannot see why a title matched, the words may be in a reaction to one viewing or in another of its names, which are not shown: say that you cannot see which. Running time is not given.',
    'A title that is not found has no stub, which does not prove that the owner never saw it. If several fit, ask the owner which one they mean.',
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
      const found = await searchLibrary(ports, { ...asked, limit });
      const { items } = found;
      const next = cursorText(found.next);
      return { ok: true as const, structured: { items, next }, text: textOf(items, next) };
    });
  },
});
