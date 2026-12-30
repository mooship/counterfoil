import { addTitleSchema } from '#domain/add-title.ts';
import { checkTitlesSchema } from '#domain/check-titles.ts';
import { deleteViewingSchema } from '#domain/delete-viewing.ts';
import { editViewingSchema } from '#domain/edit-viewing.ts';
import { finishSeasonSchema } from '#domain/finish-season.ts';
import type { ItemReply, RefusalCode } from '#domain/item-reply.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { logEverySeasonSchema } from '#domain/log-every-season.ts';
import { logViewingsSchema } from '#domain/log-viewings.ts';
import { orderWatchlistSchema } from '#domain/order-watchlist.ts';
import { recordSuggestionsSchema } from '#domain/record-suggestions.ts';
import { resolveSuggestionsSchema } from '#domain/resolve-suggestions.ts';
import type { Season } from '#domain/season.ts';
import { setTasteRuleSchema } from '#domain/set-taste-rule.ts';
import type { Status } from '#domain/status.ts';
import type { Title } from '#domain/title.ts';
import { undoSchema } from '#domain/undo-change.ts';
import { updateStubsSchema } from '#domain/update-stubs.ts';
import { addTitle } from '../add-title.ts';
import type { RequestResult, Sender } from '../answer-request.ts';
import { checkTitles } from '../check-titles.ts';
import { deleteViewing } from '../delete-viewing.ts';
import { editViewing } from '../edit-viewing.ts';
import { finishSeason } from '../finish-season.ts';
import { logEverySeason } from '../log-every-season.ts';
import { type LogPorts, logViewings } from '../log-viewings.ts';
import { orderWatchlist } from '../order-watchlist.ts';
import type { Jobs } from '../ports/jobs.ts';
import type { NewId } from '../ports/new-id.ts';
import type { Seasons } from '../ports/seasons.ts';
import type { Taste } from '../ports/taste.ts';
import { readTasteProfile } from '../read-taste-profile.ts';
import { recordSuggestions } from '../record-suggestions.ts';
import { resolveSuggestions } from '../resolve-suggestions.ts';
import { setTasteRule } from '../set-taste-rule.ts';
import { type UndoPorts, undoChange } from '../undo-change.ts';
import { updateStubs } from '../update-stubs.ts';
import { createInMemoryStorage } from './storage.ts';

/** Sees what they replace, so a test may change anything as the owner without `seen`. */
export const owner: Sender = {
  actor: 'owner',
  clientId: null,
  clientName: null,
  begunAt: new Date(0),
};
const assistant: Sender = {
  actor: 'assistant',
  clientId: 'example',
  clientName: 'Example',
  begunAt: new Date(0),
};

type Ports = UndoPorts & LogPorts & { taste: Taste; seasons: Seasons; jobs: Jobs };

/** The use cases as the API and MCP will call them: with input that a schema has read. */
export function createUseCases(ports: Ports) {
  return {
    log: (viewings: readonly object[], sender = assistant) =>
      logViewings(ports, logViewingsSchema.parse({ viewings }), sender),
    update: (stubs: readonly object[], sender = assistant) =>
      updateStubs(ports, updateStubsSchema.parse({ stubs }), sender),
    finish: (input: object, sender = owner) =>
      finishSeason(ports, finishSeasonSchema.parse(input), sender),
    every: (input: object, sender = owner) =>
      logEverySeason(ports, logEverySeasonSchema.parse(input), sender),
    edit: (input: object, sender = assistant) =>
      editViewing(ports, editViewingSchema.parse(input), sender),
    remove: (input: object, sender = assistant) =>
      deleteViewing(ports, deleteViewingSchema.parse(input), sender),
    order: (input: object, sender = assistant) =>
      orderWatchlist(ports, orderWatchlistSchema.parse(input), sender),
    add: (input: object, sender = assistant) => {
      // A status is not part of the schema, which is what the app's API takes.
      const { status, ...said } = input as { status?: Status };
      const title = addTitleSchema.parse(said);
      return addTitle(ports, { ...title, ...(status && { status }) }, sender);
    },
    suggest: (suggestions: readonly object[], sender = assistant) =>
      recordSuggestions(ports, recordSuggestionsSchema.parse({ suggestions }), sender),
    resolve: (suggestions: readonly object[], sender = assistant) =>
      resolveSuggestions(ports, resolveSuggestionsSchema.parse({ suggestions }), sender),
    rule: (input: object, sender = assistant) =>
      setTasteRule(ports, setTasteRuleSchema.parse(input), sender),
    profile: () => readTasteProfile(ports),
    check: (titles: readonly object[]) => checkTitles(ports, checkTitlesSchema.parse({ titles })),
    undo: (changeId: string, sender = assistant) =>
      undoChange(ports, undoSchema.parse({ changeId }), sender),
    undoWrite: (writeId: string | null, sender = assistant) =>
      undoChange(ports, undoSchema.parse({ writeId }), sender),
  };
}

/** A library of its own for one test, with a clock that moves only when told to. */
export function createTestLibrary() {
  let time = Date.UTC(2026, 11, 24, 10);
  let made = 0;
  const newId = () => {
    made += 1;
    return `01a2a558-f400-7000-8000-${String(made).padStart(12, '0')}`;
  };
  const storage = createInMemoryStorage(newId);
  const ports: Ports = {
    ...storage,
    newId,
    now: () => new Date(time),
    hash: async (text) => `hash of ${text}`,
    configuredTimeZone: 'UTC',
  };
  const useCases = createUseCases(ports);
  return {
    ...useCases,
    ports,
    seasons: storage.seasons,
    jobs: storage.jobs,
    newId,
    wait: (minutes: number) => {
      time += minutes * 60_000;
    },
    /** Writes a title as it is to be, which is how a link of it changes here. */
    async relink(before: Title, after: Title) {
      await storage.library.save([{ changes: [linkChange(before, after, newId, ports.now())] }]);
    },
    async addTitle(input: object = {}) {
      const added = await useCases.add({
        kind: 'film',
        name: 'The Paper Lighthouse',
        isDifferent: true,
        ...input,
      });
      const { title } = acceptedIn(added);
      if (!title) throw new Error('There is no title');
      return title;
    },
    entry: async (titleId: string) => (await storage.library.findEntries([titleId]))[0],
    /** Newest first. */
    changes: async () => (await storage.changeLog.listChanges({}, { limit: 100 })).items,
  };
}

function linkChange(before: Title, after: Title, newId: NewId, createdAt: Date) {
  const who = { actor: 'owner', clientId: null, clientName: null } as const;
  const what = { operation: 'link_title', entity: 'title' } as const;
  return { id: newId(), ...who, ...what, createdAt, before, after };
}

/** Seasons from 1 to `last`, each long out. */
export function seasonsTo(last: number): Season[] {
  return Array.from({ length: last }, (_, index) => ({
    number: index + 1,
    name: null,
    episodeCount: 8,
    premieredOn: `${1900 + index}-01-01`,
  }));
}

/**
 * Saves these as the seasons of a series, as a step of the weekly run would, having linked
 * the title to a record of TVmaze if it had none.
 */
export async function giveSeasons(
  {
    library,
    seasons,
    jobs,
    newId,
    now,
  }: Pick<Ports, 'library' | 'seasons' | 'jobs' | 'newId' | 'now'>,
  titleId: string,
  listed: readonly Season[],
  { endYear = null, at = now() }: { endYear?: number | null; at?: Date } = {},
): Promise<void> {
  const [entry] = await library.findEntries([titleId]);
  if (!entry) throw new Error('There is no title');
  const { title } = entry;
  let link = title.externalIds.find(({ provider }) => provider === 'tvmaze');
  if (!link) {
    link = { provider: 'tvmaze', externalId: titleId };
    const after = { ...title, externalIds: [...title.externalIds, link] };
    await library.save([{ changes: [linkChange(title, after, newId, now())] }]);
  }
  const name = 'season_refresh';
  const job = (await jobs.find(name)) ?? {
    ...{ name, stepId: 'none', startedAt: at, finishedAt: null, position: null },
    ...{ stepsBegun: 0, done: 0, failed: 0, errorCode: null },
  };
  await jobs.save(job, null, at);
  const saved = await seasons.saveStep({
    provider: 'tvmaze',
    refreshed: [{ titleId, externalId: link.externalId, endYear, seasons: listed }],
    job: { ...job, stepId: newId() },
    seen: job.stepId,
    now: at,
  });
  if (!saved) throw new Error('The seasons were not saved');
}

function itemOf(result: RequestResult, place: number): ItemReply {
  const item = result.ok ? result.items[place] : undefined;
  if (!item) throw new Error('There is no such item');
  return item;
}

/** An item that was accepted, with its records by kind. */
export function acceptedIn(result: RequestResult, place = 0) {
  const item = itemOf(result, place);
  if (!item.ok) throw new Error(`The item was refused: ${item.code}`);
  const find = <Entity extends LibraryRecord['entity']>(entity: Entity) =>
    item.records.find((each) => each.entity === entity)?.record as
      | Extract<LibraryRecord, { entity: Entity }>['record']
      | undefined;
  return {
    ...item,
    suggestion: find('suggestion'),
    rule: find('taste_rule'),
    title: find('title'),
    stub: find('stub'),
    viewing: find('viewing'),
  };
}

export function refusedIn(result: RequestResult, place = 0) {
  const item = itemOf(result, place);
  if (item.ok) throw new Error('The item was accepted');
  return item;
}

export function codesIn(
  result: RequestResult,
): (RefusalCode | 'saved' | 'already_logged' | 'unchanged')[] {
  if (!result.ok) throw new Error('The request was refused');
  return result.items.map((item) => (item.ok ? item.outcome : item.code));
}
