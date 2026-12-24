import { z } from 'zod';
import { idSchema, textSchema } from './record.ts';
import { titleKindSchema } from './title.ts';

const providerIdSchema = z.enum(['tvmaze', 'wikidata']);
export type ProviderId = z.infer<typeof providerIdSchema>;

export const catalogueQuerySchema = z.strictObject({
  text: textSchema(200),
  kind: titleKindSchema.optional(),
});
export type CatalogueQuery = z.infer<typeof catalogueQuerySchema>;

/** Which record of which catalogue a title in the library is. */
export const linkTitleSchema = z.strictObject({
  titleId: idSchema,
  provider: providerIdSchema,
  externalId: textSchema(200),
});
