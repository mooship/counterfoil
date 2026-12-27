import { z } from 'zod';
import { findTitle } from '#application/find-title.ts';
import { catalogueQuerySchema, providerIdSchema } from '#domain/catalogue.ts';
import { statusOrNone, titleFields } from './fields.ts';
import { moreText, nextSchema, pageInput, sliceOf } from './page.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const input = catalogueQuerySchema.extend({
  text: catalogueQuerySchema.shape.text.describe('The name of a film or series, or part of it.'),
  ...pageInput(10),
});

const candidateSchema = z.object({
  ...titleFields,
  titleId: titleFields.titleId
    .nullable()
    .describe('Null if the library does not have it. Other tools take this ID.'),
  hasStub: z.boolean().describe('Whether the owner has a stub for it.'),
  status: statusOrNone,
  records: z
    .array(z.object({ provider: providerIdSchema, externalId: z.string() }))
    .describe(
      'Where the catalogues have it, which add_title takes as it is. Empty for a title from the library, unless that one lacks a Wikidata record that they have.',
    ),
});

const output = z.object({
  items: z.array(candidateSchema),
  total: z.int(),
  next: nextSchema,
  isCutShort: z
    .boolean()
    .describe('Whether the library has more with these words. Call again with more of the name.'),
  failures: z
    .array(z.object({ provider: providerIdSchema, reason: z.string() }))
    .describe('Catalogues that did not answer, so what they have is missing.'),
});

/** Enough to tell it from another of the same name and year, and to add it. */
function lineOf(candidate: z.input<typeof candidateSchema>) {
  const { titleId, name, originalName, year, endYear, kind, status } = candidate;
  const { originalLanguage: language, genres, runtimeMinutes, records } = candidate;
  return {
    ...{ titleId, name, ...(originalName && { originalName }), year, kind, status },
    ...(kind === 'series' && { endYear }),
    ...(language && { language }),
    ...(genres.length > 0 && { genres }),
    ...(runtimeMinutes && { runtimeMinutes }),
    ...(records.length > 0 && { records }),
  };
}

export const findTitleTool = defineTool({
  name: 'find_title',
  title: 'Find a title',
  description: [
    'Finds films and series by name, to tell which one is meant and to get its titleId: first those in the library, then those in the catalogues.',
    'If more than one could be meant, ask the owner which, saying what tells them apart, such as the year, the kind and the original name. Never pick one yourself.',
    'To filter what the owner has recorded, use search_library instead. To check several titles at once, use check_titles.',
    'Asks Wikidata and TVmaze on the internet, so send the name of a title only, and nothing about the owner.',
  ].join('\n'),
  scope: 'library:read',
  input,
  output,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: true,
  },
  async run(ports, { limit, after, ...query }, _app, signal) {
    const { candidates, isCutShort, failures } = await findTitle(ports, query, signal);
    const items = candidates.map((each) => ({ ...each, hasStub: each.status !== null }));
    const failed = failures.map(({ provider }) => ` ${provider} did not answer.`).join('');
    const ask = items.length > 1 ? ' If more than one could be meant, ask the owner which.' : '';
    const cut = isCutShort
      ? ' The library has more with these words: if the one meant is not here, call again with more of the name.'
      : '';
    return withinSize(limit, 1, (count) => {
      const structured = {
        ...sliceOf(items, after, count),
        total: items.length,
        isCutShort,
        failures,
      };
      const heading = `Titles that fit: ${items.length}. get_stub gives all of one with a titleId.${ask}${cut}${failed}${moreText(structured.next)}`;
      const lines = structured.items.map(lineOf);
      return { ok: true as const, structured, text: dataText(heading, lines) };
    });
  },
});
