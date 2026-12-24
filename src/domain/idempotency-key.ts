import { z } from 'zod';

/** Chosen by the caller, such as a UUID, and never changed on the way in. */
export const idempotencyKeySchema = z.string().min(1).max(200);
