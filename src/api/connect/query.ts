import { z } from 'zod';

/** What follows the `?` at /authorize. Longer than any app needs, and far less than a body may be. */
export const requestQuerySchema = z.string().max(8000);
