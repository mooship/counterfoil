import { m } from '../../paraglide/messages.js';
import { api } from '../../server/api.ts';
import { refusalOf, type useWrite } from '../../server/write.ts';
import { RequestFailed } from '../../sign-in/requests.ts';
import type { Chosen } from './values.ts';

/** Why a write of this form was refused, in words that are fetched with it. */
const words: Record<string, () => string> = {
  title_not_found: m.refused_title_not_found,
  viewing_not_found: m.refused_viewing_not_found,
  season_needed: m.refused_season_needed,
  season_not_allowed: m.refused_season_not_allowed,
  date_in_future: m.refused_date_in_future,
  title_exists: m.refused_title_exists,
  held_by_another: m.refused_held_by_another,
  record_not_found: m.refused_record_not_found,
  catalogue_failed: m.refused_catalogue_failed,
  seasons_missing: m.refused_seasons_missing,
  seasons_old: m.refused_seasons_old,
  status_needed: m.refused_status_needed,
  too_many_season_dates: m.refused_too_many_season_dates,
};

export function refused(error: unknown) {
  const { code } = error as { code: string };
  const own = Object.hasOwn(words, code) ? words[code] : undefined;
  return own ? new RequestFailed({ code, message: own() }) : refusalOf(error);
}

export type NewTitle = Exclude<Chosen, { source: 'library' }>;

/** Puts a title that is not in the library into it. */
export function addTitle(
  write: ReturnType<typeof useWrite>,
  title: NewTitle,
  isDifferent: boolean,
) {
  const different = isDifferent && { isDifferent };
  if (title.source === 'catalogue') {
    const { kind, records } = title.match;
    const json = { kind, records, ...different };
    // A title with no stub is in no list.
    return write(json, (header) => api.titles['from-catalogues'].$post({ json, header }), null);
  }
  const year = title.year.trim();
  const json = {
    kind: title.kind,
    name: title.name.trim(),
    ...(year !== '' && { year: Number(year) }),
    ...different,
  };
  return write(json, (header) => api.titles.$post({ json, header }), null);
}
