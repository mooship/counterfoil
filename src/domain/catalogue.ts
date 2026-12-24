import { z } from 'zod';
import { idSchema, textSchema } from './record.ts';
import { titleKindSchema } from './title.ts';

export const providerIdSchema = z.enum(['tvmaze', 'wikidata']);
export type ProviderId = z.infer<typeof providerIdSchema>;

export const catalogueQuerySchema = z.strictObject({
  text: textSchema(200),
  kind: titleKindSchema.optional(),
});
export type CatalogueQuery = z.infer<typeof catalogueQuerySchema>;

/** Which record of which catalogue. */
const catalogueRecordSchema = z.strictObject({
  provider: providerIdSchema,
  externalId: textSchema(200),
});

/** For a title that was typed by hand. */
export const linkTitleSchema = catalogueRecordSchema.extend({ titleId: idSchema });
export type LinkTitle = z.infer<typeof linkTitleSchema>;

/** One match of a catalogue search. All else about it is read from the catalogues again. */
export const addFromCataloguesSchema = z.strictObject({
  kind: titleKindSchema,
  records: z
    .array(catalogueRecordSchema)
    .min(1)
    .max(providerIdSchema.options.length)
    .refine((records) => new Set(records.map(({ provider }) => provider)).size === records.length, {
      error: 'A title is one record at most of each catalogue',
    }),
  /** Says that this is not one of the titles that go by the same name. */
  isDifferent: z.boolean().default(false),
});
export type AddFromCatalogues = z.infer<typeof addFromCataloguesSchema>;
