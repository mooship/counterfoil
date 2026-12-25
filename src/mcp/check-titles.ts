import { z } from 'zod';
import { checkTitles, type TitleCheck } from '#application/check-titles.ts';
import { checkTitlesSchema } from '#domain/check-titles.ts';
import { ratingSchema } from '#domain/rating.ts';
import { suggestionOutcomeSchema, suggestionReasonSchema } from '#domain/suggestion.ts';
import { seasonNumberSchema } from '#domain/viewing.ts';
import { statusOrNone, titleFields } from './fields.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const { titleId, kind, name, year, runtimeMinutes } = titleFields;

const reportSchema = z.object({
  ...{ titleId, kind, name, year, runtimeMinutes },
  isSeen: z.boolean(),
  isDropped: z.boolean(),
  isWatchlisted: z.boolean(),
  isDismissed: z.boolean().describe('Turned down when it was last suggested.'),
  status: statusOrNone,
  rating: ratingSchema,
  seasonsWatched: z.array(seasonNumberSchema.unwrap()),
  lastWatchedOn: z.iso.date().nullable(),
  openSuggestionId: z.string().nullable(),
  answer: z
    .object({
      suggestionId: z.string(),
      outcome: suggestionOutcomeSchema,
      reason: suggestionReasonSchema.nullable().describe("The owner's words."),
    })
    .nullable()
    .describe('What the owner last answered to a suggestion of it.'),
});

const resultSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('found'), title: reportSchema }),
  z.object({
    outcome: z.literal('ambiguous'),
    candidates: z.array(reportSchema),
    total: z.int(),
    isCutShort: z.boolean(),
  }),
  z.object({ outcome: z.literal('unknown'), sameName: z.array(reportSchema) }),
]);

const output = z.object({
  results: z.array(resultSchema).describe('One for each title, in the order asked.'),
  notAnswered: z
    .int()
    .describe('How many of the last titles did not fit. Send them again in a new call.'),
});

type Report = z.infer<typeof reportSchema>;

/** What a line says of one title: enough to tell it apart and to leave it out or not. */
function briefly({ titleId, name, year, kind, status, rating, ...report }: Report) {
  const history = [
    ...(report.isSeen ? ['seen'] : []),
    ...(report.isDropped ? ['dropped'] : []),
    ...(report.isWatchlisted ? ['watchlisted'] : []),
    ...(report.isDismissed ? ['turned down'] : []),
  ];
  return { titleId, name, year, kind, status, rating, history };
}

function lineOf(result: TitleCheck) {
  const { outcome } = result;
  if (outcome === 'found') return { outcome, titles: [briefly(result.title)] };
  const titles = outcome === 'ambiguous' ? result.candidates : result.sameName;
  return { outcome, titles: titles.map(briefly) };
}

function headingOf(results: readonly TitleCheck[], notAnswered: number): string {
  const rest =
    notAnswered > 0 ? ` The last ${notAnswered} did not fit: send them again in a new call.` : '';
  const unsure = results.some(({ outcome }) => outcome === 'ambiguous')
    ? ' Where one is ambiguous, ask the owner which they mean.'
    : '';
  return `Titles checked: ${results.length}.${unsure}${rest}`;
}

export const checkTitlesTool = defineTool({
  name: 'check_titles',
  title: 'Check titles',
  description: [
    'Says for up to 25 films or series what the owner has done with each: seen, dropped, on the watchlist or turned down. Call it before you present candidates.',
    'Give each as a titleId, or as a name with its year. A result is found, ambiguous or unknown. If it is ambiguous, ask the owner which one they mean, and never guess.',
    'Unknown means that the library has nothing of it, which does not prove that the owner never saw it.',
  ].join('\n'),
  scope: 'library:read',
  input: checkTitlesSchema,
  output,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  async run(ports, asked) {
    const all = await checkTitles(ports, asked);
    return withinSize(all.length, 1, (count) => {
      const results = all.slice(0, count);
      const notAnswered = all.length - count;
      const text = dataText(headingOf(results, notAnswered), results.map(lineOf));
      return { ok: true as const, structured: { results, notAnswered }, text };
    });
  },
});
