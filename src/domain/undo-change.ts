import { z } from 'zod';
import { idSchema } from './record.ts';

/** Undoes everything that was written together with this change. */
export const undoChangeSchema = z.strictObject({ changeId: idSchema });
export type UndoChange = z.infer<typeof undoChangeSchema>;
