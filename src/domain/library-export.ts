import { z } from 'zod';
import { changeSchema } from './change.ts';
import { losesFields } from './loses-fields.ts';
import { preferencesSchema } from './preferences.ts';
import { idSchema, timestampSchema } from './record.ts';
import { seasonSchema } from './season.ts';
import { stubSchema } from './stub.ts';
import { suggestionSchema } from './suggestion.ts';
import { tasteRuleSchema } from './taste-rule.ts';
import { titleSchema } from './title.ts';
import { viewingRecordSchema } from './viewing.ts';

/** `library` is everything as JSON, and `viewings` a table for a spreadsheet. */
export const exportKindSchema = z.enum(['library', 'viewings']);
export type ExportKind = z.infer<typeof exportKindSchema>;

/** The lists of the file, in its order. None comes before what its records point to. */
export const exportListSchema = z.enum([
  'titles',
  'stubs',
  'viewings',
  'suggestions',
  'tasteRules',
  'changes',
]);
export type ExportList = z.infer<typeof exportListSchema>;

export const EXPORT_FORMAT = 'counterfoil-library';
/**
 * One more with every change to the shape of the file, be it one new field in a record. Readers
 * refuse what they do not know, so that an import never drops anything unsaid.
 */
export const EXPORT_VERSION = 1;

const writtenSchema = z.object({ createdAt: timestampSchema, updatedAt: timestampSchema });

/** Which catalogue record the seasons of a series came from. */
const seasonsFromSchema = writtenSchema.extend({
  provider: z.string(),
  externalId: z.string(),
  endYear: z.int().nullable(),
});

/** What the file says of itself, before its lists. */
export const exportAboutSchema = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: timestampSchema,
  preferences: preferencesSchema.nullable(),
});

export type ExportAbout = z.infer<typeof exportAboutSchema>;

/** What each list is made of. */
export const exportRecordSchemas = {
  titles: titleSchema.extend({
    seasons: z.array(seasonSchema.extend(writtenSchema.shape)),
    seasonsFrom: seasonsFromSchema.nullable(),
  }),
  stubs: stubSchema,
  viewings: viewingRecordSchema,
  suggestions: suggestionSchema,
  tasteRules: tasteRuleSchema,
  changes: changeSchema.and(
    z.object({ writeId: idSchema.nullable(), undoneAt: timestampSchema.nullable() }),
  ),
} satisfies Record<ExportList, z.ZodType>;

const fileSchema = exportAboutSchema.extend({
  titles: z.array(exportRecordSchemas.titles),
  stubs: z.array(exportRecordSchemas.stubs),
  viewings: z.array(exportRecordSchemas.viewings),
  suggestions: z.array(exportRecordSchemas.suggestions),
  tasteRules: z.array(exportRecordSchemas.tasteRules),
  changes: z.array(exportRecordSchemas.changes),
} satisfies Record<ExportList, z.ZodType>);

/**
 * The file that an export makes, which is what an import has to read. The records are those
 * of the library, with the same rules, and a field that none of them has is refused at any depth.
 */
export const libraryExportSchema = z.unknown().transform((file, context) => {
  const { data, error } = fileSchema.safeParse(file);
  if (data && !losesFields(file, data)) return data;
  const issues = error?.issues ?? [
    { message: 'A field that this version does not have', path: [] },
  ];
  for (const { message, path } of issues) context.addIssue({ code: 'custom', message, path });
  return z.NEVER;
});
