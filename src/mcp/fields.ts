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
  'Why, as codes from a fixed list: what the owner picked or said, never inferred.';

export const REASONS_RULE =
  'Reasons are codes from a fixed list that say why. Send one only if the owner said so, and never infer one from a rating, a reaction or their tone.';

export const RATED_AFTER_SEASON =
  'The latest season finished when the overall rating, reaction or reasons were last written, so they do not cover later seasons.';

export const UP_TO_DATE =
  'A series that is being watched, with every season that is out finished, that has not ended.';

export const statusOrNone = statusSchema.nullable().describe('Null if the title has no stub.');
