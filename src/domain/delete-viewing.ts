import { z } from 'zod';
import { idSchema } from './record.ts';
import { stubSchema } from './stub.ts';

export const deleteViewingSchema = z.strictObject({
  viewingId: idSchema,
  /** The version of the stub that the caller has seen, which covers its viewings too. */
  version: stubSchema.shape.version.optional(),
});
export type DeleteViewing = z.infer<typeof deleteViewingSchema>;
