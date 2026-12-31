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

export const REASONS =
  'Why, as codes from a fixed list: what the owner picked, named or agreed to.';

export const RATED_AFTER_SEASON =
  'The latest season finished when the overall rating, reaction or reasons were last written, so they do not cover later seasons.';

export const FIRST_AIRING =
  'Of a season: its first airing anywhere, which may not be when it can be seen where the owner is.';

export const LOCAL_DATE =
  "The owner's own date for the season, which decides where there is one, if the catalogue lists the season. Null if none.";

export const UP_TO_DATE =
  'A series that is being watched, with every season that is out finished, that has not ended.';

export const statusOrNone = statusSchema.nullable().describe('Null if the title has no stub.');
