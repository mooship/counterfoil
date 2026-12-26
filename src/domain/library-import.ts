import { z } from 'zod';
import { type ExportList, exportListSchema, exportRecordSchemas } from './library-export.ts';
import { idSchema } from './record.ts';

/** Far more than a library of thousands of titles takes, and far less than a database may hold. */
export const MAX_IMPORT_PARTS = 2_000;
export const MAX_IMPORT_BYTES = 100_000_000;

/** A file as it is announced. Both are read by rules of their own, which say more than that it is not valid. */
export const startImportSchema = z.strictObject({ about: z.unknown(), counts: z.unknown() });

/** How many records each list of the file has, to notice one that has lost some. */
export const importCountsSchema = z.strictObject(
  Object.fromEntries(exportListSchema.options.map((list) => [list, z.int().min(0)])) as Record<
    ExportList,
    z.ZodInt
  >,
);
export type ImportCounts = z.infer<typeof importCountsSchema>;

export const importIdSchema = z.strictObject({ id: idSchema });

const partOf = <List extends ExportList>(list: List) =>
  z.strictObject({
    id: idSchema,
    /** Sent again under the same number, a part takes the place of what came before. */
    number: z.int().min(1).max(MAX_IMPORT_PARTS),
    list: z.literal(list),
    records: z.array(exportRecordSchemas[list]).min(1),
  });

/** Some records of one list, in the order of the file. */
export const importPartSchema = z.discriminatedUnion('list', [
  partOf('titles'),
  partOf('stubs'),
  partOf('viewings'),
  partOf('suggestions'),
  partOf('tasteRules'),
  partOf('changes'),
]);
export type ImportPart = z.infer<typeof importPartSchema>;
