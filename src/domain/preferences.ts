import { z } from 'zod';
import { timeZoneSchema } from './viewing-date.ts';

/** What the owner has chosen for the instance, and not for one device. */
export const preferencesSchema = z.strictObject({ timeZone: timeZoneSchema });
export type Preferences = z.infer<typeof preferencesSchema>;
