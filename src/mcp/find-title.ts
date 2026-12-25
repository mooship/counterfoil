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
    .describe('Where the catalogues have it. Empty for a title from the library.'),
});

const output = z.object({
  items: z.array(candidateSchema),
  total: z.int(),
  next: nextSchema,
  isCutShort: z
    .boolean()
    .describe('Whether the library may have more of this name. A longer name narrows it.'),
  failures: z
    .array(z.object({ provider: providerIdSchema, reason: z.string() }))
    .describe('Catalogues that did not answer, so what they have is missing.'),
});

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
    const structured = await withinSize(limit, (count) => ({
      ...sliceOf(items, after, count),
      total: items.length,
      isCutShort,
      failures,
    }));
    const found = `Titles that fit: ${items.length}.`;
    const ask = items.length > 1 ? ' If more than one could be meant, ask the owner which.' : '';
    const failed = failures.map(({ provider }) => ` ${provider} did not answer.`).join('');
    const heading = `${found}${ask}${failed}${moreText(structured.next)}`;
    return { ok: true, structured, text: dataText(heading, structured.items) };
  },
});
