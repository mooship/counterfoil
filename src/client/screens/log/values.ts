import { isPossibleYear } from '#domain/bounds.ts';
import { todayIn, yesterdayIn } from '#domain/day.ts';
import type { Reason } from '#domain/reasons.ts';
import type { Status } from '#domain/status.ts';
import { type StubColour, stubColourFor } from '#domain/stub-colour.ts';
import type { TitleKind } from '#domain/title.ts';
import type { CatalogueMatch, TitleEntry } from '../../server/later-queries.ts';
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
      /** Not known of a title that a catalogue answered with. */
      isUpToDate?: boolean | undefined;
    }
  | { source: 'catalogue'; match: CatalogueMatch }
  | { source: 'hand'; kind: TitleKind; name: string; year: string };

export type DateChoice = 'today' | 'yesterday' | 'pick' | 'unknown' | 'kept';

export type Values = {
  /** Null for the one that is chosen beforehand, and `every` for all that are out and not logged. */
  season: number | 'every' | null;
  rating: number | null;
  /** In the order of the domain's list. */
  reasons: Reason[];
  reaction: string;
  date: DateChoice;
  picked: string;
  finished: boolean;
};

export const blank: Values = {
  season: null,
  rating: null,
  reasons: [],
  reaction: '',
  date: 'today',
  picked: '',
  finished: true,
};

export function libraryTitle({
  title,
  stub,
  isUpToDate,
}: {
  title: Pick<TitleEntry['title'], 'id' | 'kind' | 'name' | 'year' | 'endYear'>;
  stub: TitleEntry['stub'];
  isUpToDate?: boolean | undefined;
}): Chosen {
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
    isUpToDate,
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
  const { watchedOn, datePrecision, seasonNumber, rating, reasons, reaction, completed } = viewing;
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
    reasons,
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

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** What differs in what was thought, of a viewing or of a title as a whole. */
export function verdictChanges(from: Values, to: Values) {
  return {
    ...(to.rating !== from.rating && { rating: to.rating }),
    ...(to.reaction !== from.reaction && { reaction: to.reaction.trim() || null }),
    ...(!isSame(to.reasons, from.reasons) && { reasons: to.reasons }),
  };
}

/** What differs from the viewing as it is, so that nothing else is written over. */
export function changesTo(from: Values, to: Values, timeZone: string) {
  return {
    ...(to.season !== from.season && typeof to.season === 'number' && { seasonNumber: to.season }),
    ...((to.date !== from.date || to.picked !== from.picked) && dateOf(to, timeZone)),
    ...verdictChanges(from, to),
    ...(to.finished !== from.finished && { completed: to.finished }),
  };
}

/** What was typed, over the viewing as it has since become. */
export function typedOver(from: Values, typed: Values, fresh: Values): Values {
  const changed = Object.entries(typed).filter(
    ([key, value]) => !isSame(value, from[key as keyof Values]),
  );
  // A day is the choice and what was picked, which mean nothing apart.
  const { date, picked } = typed;
  const isDated = date !== from.date || picked !== from.picked;
  return { ...fresh, ...Object.fromEntries(changed), ...(isDated && { date, picked }) };
}

export const nameOf = (chosen: Chosen) =>
  chosen.source === 'catalogue' ? chosen.match.name : chosen.name.trim();

export const kindOf = (chosen: Chosen) =>
  chosen.source === 'catalogue' ? chosen.match.kind : chosen.kind;

export function detailsOfChosen(chosen: Chosen): string {
  if (chosen.source === 'catalogue') return detailsOf(chosen.match);
  if (chosen.source === 'library') return detailsOf(chosen);
  return detailsOf({ kind: chosen.kind, year: Number(chosen.year) || null, endYear: null });
}

/** A problem that the owner can put right before anything is sent. */
export type Missing = 'name' | 'year' | 'date';

/** `today` is left to the server while the time zone is not known. */
export function missingIn(
  chosen: Chosen,
  values: Values,
  today: string | undefined,
  /** Kept without a viewing, so that no date is asked for. */
  isKept = false,
): Missing | undefined {
  if (chosen.source === 'hand') {
    const year = chosen.year.trim();
    if (chosen.name.trim() === '') return 'name';
    if (year !== '' && !isPossibleYear(Number(year))) return 'year';
  }
  if (isKept || values.date !== 'pick') return undefined;
  const isLater = today !== undefined && values.picked > today;
  return values.picked === '' || isLater ? 'date' : undefined;
}

type Said = { rating: number | null; reaction: string | null; reasons: readonly Reason[] };

/**
 * What of the stub would be replaced by what is given with every season. A rating comes with
 * the reasons tapped for it, so those that the stub has go if they were not tapped.
 */
export function replacedBy(
  stub: Said,
  { rating, reaction, reasons }: Values,
): { rating: boolean; reasons: boolean; reaction: boolean } {
  const isOther = (is: unknown, said: unknown) => is !== null && said !== null && is !== said;
  return {
    rating: isOther(stub.rating, rating),
    reasons:
      (rating !== null || reasons.length > 0) &&
      stub.reasons.length > 0 &&
      !isSame(stub.reasons, reasons),
    reaction: isOther(stub.reaction, reaction.trim() || null),
  };
}

export const replacesVerdict = (stub: Said, values: Values): boolean =>
  Object.values(replacedBy(stub, values)).some(Boolean);
