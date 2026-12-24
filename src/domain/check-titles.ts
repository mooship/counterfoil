import { z } from 'zod';
import { batchOf } from './batch.ts';
import { idSchema } from './record.ts';
import { titleSchema } from './title.ts';

const { kind, name } = titleSchema.shape;

/** A year is needed with a name, as names are shared by remakes and by unrelated works. */
const titleToCheckSchema = z.union([
  z.strictObject({ titleId: idSchema }),
  z.strictObject({ name, year: z.int(), kind: kind.optional() }),
]);

export const checkTitlesSchema = z.strictObject({ titles: batchOf(titleToCheckSchema) });
export type CheckTitles = z.infer<typeof checkTitlesSchema>;
