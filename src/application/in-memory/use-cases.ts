import { addTitleSchema } from '#domain/add-title.ts';
import { checkTitlesSchema } from '#domain/check-titles.ts';
import { deleteViewingSchema } from '#domain/delete-viewing.ts';
import { editViewingSchema } from '#domain/edit-viewing.ts';
import type { ItemReply, RefusalCode } from '#domain/item-reply.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { logViewingsSchema } from '#domain/log-viewings.ts';
import { recordSuggestionsSchema } from '#domain/record-suggestions.ts';
import { resolveSuggestionsSchema } from '#domain/resolve-suggestions.ts';
import { setTasteRuleSchema } from '#domain/set-taste-rule.ts';
import { undoSchema } from '#domain/undo-change.ts';
import { updateStubsSchema } from '#domain/update-stubs.ts';
import { addTitle } from '../add-title.ts';
import type { RequestResult, Sender } from '../answer-request.ts';
import { checkTitles } from '../check-titles.ts';
import { deleteViewing } from '../delete-viewing.ts';
import { editViewing } from '../edit-viewing.ts';
import { type LogPorts, logViewings } from '../log-viewings.ts';
import type { Taste } from '../ports/taste.ts';
import { readTasteProfile } from '../read-taste-profile.ts';
import { recordSuggestions } from '../record-suggestions.ts';
import { resolveSuggestions } from '../resolve-suggestions.ts';
import { setTasteRule } from '../set-taste-rule.ts';
import { type UndoPorts, undoChange } from '../undo-change.ts';
import { updateStubs } from '../update-stubs.ts';
import { createInMemoryStorage } from './storage.ts';

/** Sees what they replace, so a test may change anything as the owner without `seen`. */
export const owner: Sender = { actor: 'owner', clientId: null, clientName: null };
const assistant: Sender = { actor: 'assistant', clientId: 'example', clientName: 'Example' };

type Ports = UndoPorts & LogPorts & { taste: Taste };

/** The use cases as the API and MCP will call them: with input that a schema has read. */
export function createUseCases(ports: Ports) {
  return {
    log: (viewings: readonly object[], sender = assistant) =>
      logViewings(ports, logViewingsSchema.parse({ viewings }), sender),
    update: (stubs: readonly object[], sender = assistant) =>
      updateStubs(ports, updateStubsSchema.parse({ stubs }), sender),
    edit: (input: object, sender = assistant) =>
      editViewing(ports, editViewingSchema.parse(input), sender),
    remove: (input: object, sender = assistant) =>
      deleteViewing(ports, deleteViewingSchema.parse(input), sender),
    add: (input: object, sender = assistant) =>
      addTitle(ports, addTitleSchema.parse(input), sender),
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
