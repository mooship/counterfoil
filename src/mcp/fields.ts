import { statusSchema } from '#domain/status.ts';
import { titleSchema } from '#domain/title.ts';

/** The fields that answers share, so that each is described once. */
const title = titleSchema.shape;

export const titleRefFields = {
  titleId: title.id,
  kind: title.kind,
  name: title.name,
  year: title.year,
};

export const titleFields = {
  ...titleRefFields,
  originalName: title.originalName,
  endYear: title.endYear,
  runtimeMinutes: title.runtimeMinutes,
  originalLanguage: title.originalLanguage,
  genres: title.genres,
};

export const statusOrNone = statusSchema.nullable().describe('Null if the title has no stub.');
