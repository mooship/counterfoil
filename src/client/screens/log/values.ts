import { isPossibleYear } from '#domain/bounds.ts';
import { todayIn, yesterdayIn } from '#domain/day.ts';
import type { Status } from '#domain/status.ts';
import { type StubColour, stubColourFor } from '#domain/stub-colour.ts';
import type { TitleKind } from '#domain/title.ts';
import type { About } from '../../offline/change.ts';
import type { CatalogueMatch, TitleEntry } from '../../server/queries.ts';
import { detailsOf } from '../stub-face.ts';

/** The title that the form is about. */
export type Chosen =
  | {
      source: 'library';
      titleId: string;
      kind: TitleKind;
      name: string;
      year: number | null;
      endYear: number | null;
      /** As it was when it was chosen, so that saving tears nothing behind a closing sheet. */
      status: Status | null;
      rating: number | null;
      colour: StubColour;
    }
  | { source: 'catalogue'; match: CatalogueMatch }
  | { source: 'hand'; kind: TitleKind; name: string; year: string };

export type NewTitle = Exclude<Chosen, { source: 'library' }>;

export type DateChoice = 'today' | 'yesterday' | 'pick' | 'unknown' | 'kept';

export type Values = {
  watched: 'yes' | 'no';
  /** Null for the one that is chosen beforehand. */
  season: number | null;
  rating: number | null;
  reaction: string;
  date: DateChoice;
  picked: string;
  finished: boolean;
};

export const blank: Values = {
  watched: 'yes',
  season: null,
  rating: null,
  reaction: '',
  date: 'today',
  picked: '',
  finished: true,
};

/** As much as the form needs of a title that has an ID. */
export type Known = {
  title: Pick<TitleEntry['title'], 'id' | 'kind' | 'name' | 'year' | 'endYear'>;
  stub: TitleEntry['stub'];
};

export function libraryTitle({ title, stub }: Known): Chosen {
  const { id, kind, name, year, endYear } = title;
  return {
    source: 'library',
    titleId: id,
    kind,
    name,
    year,
    endYear,
    status: stub?.status ?? null,
    rating: stub?.rating ?? null,
    colour: stub?.colour ?? stubColourFor(id),
  };
}

/** A catalogue's answer, which may be a title that the library already has. */
export function matchTitle(match: CatalogueMatch): Chosen {
  const { held, kind, name, year, endYear } = match;
  if (!held) return { source: 'catalogue', match };
  const { titleId, status } = held;
  const colour = stubColourFor(titleId);
  return {
    source: 'library',
    titleId,
    kind,
    name,
    year,
    endYear,
    status,
    rating: null,
    colour,
  };
}

/** The fields of a viewing as they are, to correct them. */
export function valuesOf(viewing: TitleEntry['viewings'][number], timeZone: string): Values {
  const { watchedOn, datePrecision, seasonNumber, rating, reaction, completed } = viewing;
  const now = new Date();
  const date: DateChoice =
    datePrecision === 'unknown'
      ? 'unknown'
      : datePrecision !== 'day'
        ? 'kept'
        : watchedOn === todayIn(timeZone, now)
          ? 'today'
          : watchedOn === yesterdayIn(timeZone, now)
            ? 'yesterday'
            : 'pick';
  return {
    ...blank,
    season: seasonNumber,
    rating,
    reaction: reaction ?? '',
    date,
    picked: date === 'pick' ? (watchedOn ?? '') : '',
    finished: completed,
  };
}

/** What a choice of date says, on the day it is where the owner is. */
export function dateOf({ date, picked }: Values, timeZone: string) {
  if (date === 'kept') return {};
  if (date === 'unknown') return { watchedOn: null, datePrecision: 'unknown' as const };
  const dayIn = { today: todayIn, yesterday: yesterdayIn, pick: () => picked }[date];
  return { watchedOn: dayIn(timeZone, new Date()), datePrecision: 'day' as const };
}

/** What differs from the viewing as it is, so that nothing else is written over. */
export function changesTo(from: Values, to: Values, timeZone: string) {
  return {
    ...(to.season !== from.season && to.season !== null && { seasonNumber: to.season }),
    ...((to.date !== from.date || to.picked !== from.picked) && dateOf(to, timeZone)),
    ...(to.rating !== from.rating && { rating: to.rating }),
    ...(to.reaction !== from.reaction && { reaction: to.reaction.trim() || null }),
    ...(to.finished !== from.finished && { completed: to.finished }),
  };
}

/** What was typed, over the viewing as it has since become. */
export function typedOver(from: Values, typed: Values, fresh: Values): Values {
  const changed = Object.entries(typed).filter(
    ([key, value]) => value !== from[key as keyof Values],
  );
  // A day is the choice and what was picked, which mean nothing apart.
  const { date, picked } = typed;
  const isDated = date !== from.date || picked !== from.picked;
  return { ...fresh, ...Object.fromEntries(changed), ...(isDated && { date, picked }) };
}

/** Whether the same fields have become something else. */
export const isOver = (before: object, now: object) =>
  JSON.stringify(Object.entries(before).sort()) !== JSON.stringify(Object.entries(now).sort());

export const nameOf = (chosen: Chosen) =>
  chosen.source === 'catalogue' ? chosen.match.name : chosen.name.trim();

export const kindOf = (chosen: Chosen) =>
  chosen.source === 'catalogue' ? chosen.match.kind : chosen.kind;

/** As a change names it. One that is not in the library has no ID until it is being added. */
export function aboutOf(chosen: Chosen): About {
  const { kind, year, endYear } =
    chosen.source === 'catalogue'
      ? chosen.match
      : chosen.source === 'library'
        ? chosen
        : { kind: chosen.kind, year: Number(chosen.year) || null, endYear: null };
  const titleId = chosen.source === 'library' ? chosen.titleId : '';
  return { titleId, name: nameOf(chosen), kind, year, endYear };
}

export function detailsOfChosen(chosen: Chosen): string {
  return detailsOf(aboutOf(chosen));
}

/** A problem that the owner can put right before anything is sent. */
export type Missing = 'name' | 'year' | 'date';

/** `today` is left to the server while the time zone is not known. */
export function missingIn(
  chosen: Chosen,
  values: Values,
  today: string | undefined,
): Missing | undefined {
  if (chosen.source === 'hand') {
    const year = chosen.year.trim();
    if (chosen.name.trim() === '') return 'name';
    if (year !== '' && !isPossibleYear(Number(year))) return 'year';
  }
  if (values.watched === 'no' || values.date !== 'pick') return undefined;
  const isLater = today !== undefined && values.picked > today;
  return values.picked === '' || isLater ? 'date' : undefined;
}
