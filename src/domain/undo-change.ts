import { z } from 'zod';
import { idSchema } from './record.ts';

/** Undoes everything that was written together with this change. */
export const undoChangeSchema = z.strictObject({ changeId: idSchema });

/** The same for whoever has just written something, and knows only which write it was. */
export const undoSchema = z.union([undoChangeSchema, z.strictObject({ writeId: idSchema })]);
export type Undo = z.infer<typeof undoSchema>;
