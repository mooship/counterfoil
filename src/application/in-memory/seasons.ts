import { recordIdOf } from '#domain/change.ts';
import type { JobName } from '#domain/scheduled-job.ts';
import { aYearBefore, localDateOf } from '#domain/season.ts';
import { dayOfSeason } from '#domain/season-day.ts';
import { SEEN_STATUSES, type Status } from '#domain/status.ts';
import type { Stub } from '#domain/stub.ts';
import { externalIdKey, type Title } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import type { Jobs } from '../ports/jobs.ts';
import type { LibraryEntry } from '../ports/library.ts';
import type { NewId } from '../ports/new-id.ts';
import {
  type LinkedSeries,
  MAX_CHANGES_READ,
  NEVER_ANSWERED,
  type RefreshedSeries,
  type Seasons,
} from '../ports/seasons.ts';
import { byId, entriesIn, type InMemoryState, pageOf, type SeasonsOfSeries } from './state.ts';

/** Reads the state, and replaces it when a step is saved. */
type Store = { read(): InMemoryState; write(state: InMemoryState): void };

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

function lastDayOfMonth(day: string): string {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return dayOf(date);
}

/** The day after which a season is new, for one viewing of the season before. */
function newAfter({ watchedOn, datePrecision, createdAt }: Viewing, today: string): string {
  const logged = dayOf(createdAt);
  if (watchedOn === null) {
    const lately = aYearBefore(today);
    if (logged < lately) return logged;
    return lately;
  }
  if (datePrecision === 'day') return watchedOn;
  const end =
    datePrecision === 'month' ? lastDayOfMonth(watchedOn) : `${watchedOn.slice(0, 4)}-12-31`;
  if (logged < end) return logged;
  return end;
}

/** What was known, with what the catalogue adds to it or corrects. */
function merged(
  known: SeasonsOfSeries | undefined,
  { endYear, seasons }: RefreshedSeries,
  link: SeasonsOfSeries['link'],
  now: Date,
  newId: NewId,
): SeasonsOfSeries {
  const kept = known && externalIdKey(known.link) === externalIdKey(link) ? known : undefined;
  const byNumber = new Map(kept?.seasons.map((season) => [season.number, season]));
  for (const season of seasons) {
    const old = byNumber.get(season.number);
    byNumber.set(season.number, {
      id: old?.id ?? newId(),
      createdAt: old?.createdAt ?? now,
      number: season.number,
      name: season.name ?? old?.name ?? null,
      episodeCount: season.episodeCount ?? old?.episodeCount ?? null,
      premieredOn: season.premieredOn ?? old?.premieredOn ?? null,
    });
  }
  return {
    link,
    createdAt: kept && kept.createdAt.getTime() !== NEVER_ANSWERED ? kept.createdAt : now,
    answeredAt: now,
    updatedAt: now,
    endYear,
    seasons: [...byNumber.values()],
  };
}

/** What was known of the same record, or nothing yet, asked about just now. */
function asked(
  known: SeasonsOfSeries | undefined,
  link: SeasonsOfSeries['link'],
  now: Date,
): SeasonsOfSeries {
  if (known && externalIdKey(known.link) === externalIdKey(link)) {
    return { ...known, updatedAt: now };
  }
  const createdAt = new Date(NEVER_ANSWERED);
  return { link, createdAt, answeredAt: null, updatedAt: now, endYear: null, seasons: [] };
}

const isSeen = (status: Status | undefined) => SEEN_STATUSES.some((seen) => seen === status);

/** The day a stub was first recorded as seen, by a change that was not undone. */
function recordedAsSeen(state: InMemoryState, stub: Stub): string | null {
  const [first] = state.changes
    .filter(
      (change) =>
        change.entity === 'stub' &&
        change.undoneAt === null &&
        change.after?.id === stub.id &&
        isSeen(change.after.status),
    )
    .sort(byId);
  return first ? dayOf(first.createdAt) : null;
}

/** The highest season watched, or 0 if none is known, and the day after which more are new. */
function lastSeen(state: InMemoryState, { stub, viewings }: LibraryEntry, today: string) {
  const numbers = viewings.flatMap(({ seasonNumber }) => seasonNumber ?? []);
  if (numbers.length === 0) {
    const day = stub && isSeen(stub.status) ? recordedAsSeen(state, stub) : null;
    return day === null ? null : { highest: 0, day };
  }
  const highest = Math.max(...numbers);
  const [day] = viewings
    .filter(({ seasonNumber }) => seasonNumber === highest)
    .map((viewing) => newAfter(viewing, today))
    .sort();
  return highest === 0 || day === undefined ? null : { highest, day };
}

/** The seasons of a series that are new to the owner, each with the day it counts from. */
function newSeasonsOf(state: InMemoryState, entry: LibraryEntry, today: string) {
  const { title } = entry;
  const known = state.seasons.get(title.id);
  const seen = lastSeen(state, entry, today);
  if (!known || !seen) return [];
  if (!title.externalIds.some((id) => externalIdKey(id) === externalIdKey(known.link))) return [];
  const dates = entry.stub?.localSeasonDates ?? [];
  return known.seasons.flatMap(({ id, createdAt, ...listed }) => {
    const season = { ...listed, localDate: localDateOf(dates, listed.number) };
    const announced = createdAt > known.createdAt ? dayOf(createdAt) : null;
    const newFrom = dayOfSeason(season) ?? announced;
    return newFrom === null || newFrom <= seen.day || season.number <= seen.highest
      ? []
      : [{ id, newFrom, season }];
  });
}

/** The answer on which the list of `Seasons.findList` relies. */
export function refreshOf(state: InMemoryState, { id, externalIds }: Title) {
  const known = state.seasons.get(id);
  if (!known?.answeredAt) return null;
  const isLinked = externalIds.some((own) => externalIdKey(own) === externalIdKey(known.link));
  return isLinked ? { answeredAt: known.answeredAt, endYear: known.endYear } : null;
}

export function createInMemoryJobs({ read, write }: Store): Jobs {
  const savedAt = new Map<JobName, Date>();
  return {
    findSavedAt: async (name) => savedAt.get(name) ?? null,
    find: async (name) => read().jobs.get(name) ?? null,
    async save(job, seen, now) {
      const state = read();
      if ((state.jobs.get(job.name)?.stepId ?? null) !== seen) return false;
      write({ ...state, jobs: new Map(state.jobs).set(job.name, job) });
      savedAt.set(job.name, now);
      return true;
    },
    async noteError(name, errorCode) {
      const state = read();
      const job = state.jobs.get(name);
      if (job) write({ ...state, jobs: new Map(state.jobs).set(name, { ...job, errorCode }) });
    },
    listRuns: async () =>
      [...read().jobs.values()]
        .sort((one, other) => (one.name < other.name ? -1 : 1))
        .map(({ stepId, position, stepsBegun, ...run }) => run),
  };
}

/** The ID at the provider that is asked about, and what is known of it if it ever was. */
function linkOf(state: InMemoryState, { title }: LibraryEntry, provider: string) {
  const [link] = title.externalIds
    .filter((id) => id.provider === provider)
    .sort((one, other) => (one.externalId < other.externalId ? -1 : 1));
  const known = state.seasons.get(title.id);
  const isSame = link && known && externalIdKey(known.link) === externalIdKey(link);
  return link && { externalId: link.externalId, known: isSame ? known : undefined };
}

const isFollowed = ({ title, stub }: LibraryEntry) =>
  title.kind === 'series' && stub !== null && stub.status !== 'dropped';

export function createInMemorySeasons({ read, write }: Store, newId: NewId): Seasons {
  return {
    async listOngoing({ provider, after, year, askedBefore, limit }) {
      const state = read();
      const isOver = (endYear: number | null | undefined) =>
        typeof endYear === 'number' && endYear <= year;
      return entriesIn(state)
        .filter(isFollowed)
        .flatMap((entry) => {
          const { title } = entry;
          const link = linkOf(state, entry, provider);
          if (!link || (after !== null && title.id <= after)) return [];
          const { known } = link;
          const isResting = isOver(known?.endYear) && known && known.updatedAt > askedBefore;
          if (known && (isOver(title.endYear) || isResting)) return [];
          return [{ titleId: title.id, externalId: link.externalId }];
        })
        .sort((one, other) => (one.titleId < other.titleId ? -1 : 1))
        .slice(0, limit);
    },

    async listUnasked({ provider, after, limit }) {
      const state = read();
      const changes = state.changes
        .filter(({ id }) => after === null || id > after)
        .sort(byId)
        .slice(0, MAX_CHANGES_READ);
      const series = entriesIn(state)
        .filter(isFollowed)
        .flatMap((entry) => {
          const { title, stub } = entry;
          const last = changes.findLast((change) =>
            [title.id, stub?.id].includes(recordIdOf(change)),
          );
          const link = linkOf(state, entry, provider);
          if (!last || !link || link.known) return [];
          return [{ titleId: title.id, externalId: link.externalId, changeId: last.id }];
        })
        .sort((one, other) => (one.changeId < other.changeId ? -1 : 1))
        .slice(0, limit);
      return { series, through: changes.at(-1)?.id ?? null };
    },

    async saveStep({ provider, refreshed, unanswered = [], job, seen, now }) {
      const state = read();
      if (state.jobs.get(job.name)?.stepId !== seen) return false;
      const seasons = new Map(state.seasons);
      /** Null if the series has gone or lost the link since it was asked about. */
      const stillLinked = ({ titleId, externalId }: LinkedSeries) => {
        const link = { provider, externalId };
        const title = entriesIn(state).find((entry) => entry.title.id === titleId)?.title;
        const has = title?.externalIds.some((id) => externalIdKey(id) === externalIdKey(link));
        return has ? link : null;
      };
      for (const series of refreshed) {
        const link = stillLinked(series);
        const known = seasons.get(series.titleId);
        if (link) seasons.set(series.titleId, merged(known, series, link, now, newId));
      }
      for (const series of unanswered) {
        const link = stillLinked(series);
        if (link) seasons.set(series.titleId, asked(seasons.get(series.titleId), link, now));
      }
      write({ ...state, seasons, jobs: new Map(state.jobs).set(job.name, job) });
      return true;
    },

    async listNew({ includeDropped, today }, page) {
      const state = read();
      const found = entriesIn(state).flatMap((entry) => {
        if (entry.stub?.status === 'dropped' && !includeDropped) return [];
        return newSeasonsOf(state, entry, today).map(({ id, newFrom, season }) => ({
          id,
          newFrom,
          item: { title: entry.title, colour: entry.stub?.colour ?? null, season },
        }));
      });
      const { items, next } = pageOf(found, ({ id, newFrom }) => ({ sortedBy: newFrom, id }), page);
      return { items: items.map(({ item }) => item), next };
    },

    async findList(titleId) {
      const state = read();
      const entry = entriesIn(state).find(({ title }) => title.id === titleId);
      const seasons = [...(state.seasons.get(titleId)?.seasons ?? [])]
        .sort((one, other) => one.number - other.number)
        .map(({ number, premieredOn }) => ({ number, premieredOn }));
      // As a database that has no season has nothing to say of the answer either.
      const refresh = entry && seasons.length > 0 ? refreshOf(state, entry.title) : null;
      return { seasons, refresh };
    },

    async findSeasons(titleId, today) {
      const state = read();
      const entry = entriesIn(state).find(({ title }) => title.id === titleId);
      const isNew = new Set(entry && newSeasonsOf(state, entry, today).map(({ id }) => id));
      return [...(state.seasons.get(titleId)?.seasons ?? [])]
        .sort((one, other) => one.number - other.number)
        .map(({ id, createdAt, ...season }) => ({
          ...season,
          localDate: localDateOf(entry?.stub?.localSeasonDates ?? [], season.number),
          isNew: isNew.has(id),
        }));
    },
  };
}
