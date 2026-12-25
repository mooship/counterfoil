import { z } from 'zod';
import { changeSchema } from './change.ts';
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
/** One more whenever a file could no longer be read as docs/export-format.md says. */
export const EXPORT_VERSION = 1;

const writtenSchema = z.object({ createdAt: timestampSchema, updatedAt: timestampSchema });

/** Which catalogue record the seasons of a series came from. */
const seasonsFromSchema = writtenSchema.extend({
  provider: z.string(),
  externalId: z.string(),
  endYear: z.int().nullable(),
});

/**
 * The file that an export makes, which is what an import has to read. The records are those
 * of the library, with the same rules.
 */
export const libraryExportSchema = z.strictObject({
  format: z.literal(EXPORT_FORMAT),
  version: z.literal(EXPORT_VERSION),
  exportedAt: timestampSchema,
  preferences: preferencesSchema.nullable(),
  titles: z.array(
    titleSchema.extend({
      seasons: z.array(seasonSchema.extend(writtenSchema.shape)),
      seasonsFrom: seasonsFromSchema.nullable(),
    }),
  ),
  stubs: z.array(stubSchema),
  viewings: z.array(viewingRecordSchema),
  suggestions: z.array(suggestionSchema),
  tasteRules: z.array(tasteRuleSchema),
  changes: z.array(
    changeSchema.and(
      z.object({ writeId: idSchema.nullable(), undoneAt: timestampSchema.nullable() }),
    ),
  ),
} satisfies Record<ExportList, z.ZodType> & Record<string, z.ZodType>);
