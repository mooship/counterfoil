import { z } from 'zod';
import { titleSchema } from './title.ts';

const fields = titleSchema.shape;

/** What the owner may say of a title by hand. The rest comes only from a catalogue. */
export const addTitleSchema = z.strictObject({
  kind: fields.kind,
  name: fields.name,
  originalName: fields.originalName.default(null),
  alternativeNames: fields.alternativeNames.default([]),
  year: fields.year.default(null),
  endYear: fields.endYear.default(null),
  runtimeMinutes: fields.runtimeMinutes.default(null),
  originalLanguage: fields.originalLanguage.default(null),
  overview: fields.overview.default(null),
  genres: fields.genres.default([]),
  /** Says that this is not one of the titles that go by the same name. */
  isDifferent: z.boolean().default(false),
});
export type AddTitle = z.infer<typeof addTitleSchema>;
