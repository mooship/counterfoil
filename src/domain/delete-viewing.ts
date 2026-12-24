import { z } from 'zod';
import { idSchema } from './record.ts';
import { seenStubSchema } from './stub.ts';

export const deleteViewingSchema = z.strictObject({
  viewingId: idSchema,
  /** The stub that the caller has seen, whose version covers its viewings too. */
  seen: seenStubSchema.optional(),
});
export type DeleteViewing = z.infer<typeof deleteViewingSchema>;
