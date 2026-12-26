import { z } from 'zod';
import { MAX_NAME_LENGTH } from './bounds.ts';
import { nameSetSchema, proseSchema, recordSchema, textSchema, timestampSchema } from './record.ts';

export const titleKindSchema = z.enum(['film', 'series']);
export type TitleKind = z.infer<typeof titleKindSchema>;

export const externalIdSchema = z.object({
  provider: textSchema(100),
  externalId: textSchema(200),
});
export type ExternalId = z.infer<typeof externalIdSchema>;

/** Text that two external IDs share only if they are the same. */
export function externalIdKey({ provider, externalId }: ExternalId): string {
  return JSON.stringify([provider, externalId]);
}

export const MAX_ALTERNATIVE_NAMES = 100;
export const MAX_EXTERNAL_IDS = 50;

/** Each appears once, in a fixed order, as theirs means nothing. */
const externalIdsSchema = z
  .array(externalIdSchema)
  .max(MAX_EXTERNAL_IDS)
  .transform((ids) => {
    const byKey = new Map(ids.map((id) => [externalIdKey(id), id]));
    return [...byKey].sort(([one], [other]) => (one < other ? -1 : 1)).map(([, id]) => id);
  });

export const titleSchema = recordSchema.extend({
  kind: titleKindSchema,
  name: textSchema(MAX_NAME_LENGTH),
  originalName: textSchema(MAX_NAME_LENGTH).nullable(),
  alternativeNames: z.array(textSchema(MAX_NAME_LENGTH)).max(MAX_ALTERNATIVE_NAMES),
  year: z.int().nullable(),
  endYear: z.int().nullable(),
  runtimeMinutes: z.int().min(1).nullable(),
  originalLanguage: textSchema(100).nullable(),
  overview: proseSchema(10_000).nullable(),
  imageRef: textSchema(2000).nullable(),
  genres: nameSetSchema,
  externalIds: externalIdsSchema,
  source: textSchema(100),
  sourceLicence: textSchema(500).nullable(),
  refreshedAt: timestampSchema.nullable(),
});
export type Title = z.infer<typeof titleSchema>;
