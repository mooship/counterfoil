import type { Library, Write } from '#application/ports/library.ts';
import type { Change } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import type { TasteRule } from '#domain/taste-rule.ts';
import type { Title } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import { createTestIds } from './storage-under-test.ts';

const start = Date.UTC(2026, 11, 24);

/** Makes invented records, each a second after the last, and the changes that write them. */
export function createExamples() {
  const newId = createTestIds();
  let seconds = 0;
  const now = () => {
    seconds += 1;
    return new Date(start + seconds * 1000);
  };
  const made = () => {
    const at = now();
    return { id: newId(), createdAt: at, updatedAt: at };
  };

  const title = (values: Partial<Title> = {}): Title => ({
    ...made(),
    kind: 'film',
    name: 'The Paper Lighthouse',
    originalName: null,
    alternativeNames: [],
    year: 2019,
    endYear: null,
    runtimeMinutes: 104,
    originalLanguage: null,
    overview: null,
    imageRef: null,
    genres: [],
    externalIds: [],
    source: 'manual',
    sourceLicence: null,
    refreshedAt: null,
    ...values,
  });
  const stub = (of: Title, values: Partial<Stub> = {}): Stub => ({
    ...made(),
    titleId: of.id,
    status: 'watched',
    rating: null,
    reaction: null,
    reasons: [],
    whereWatched: null,
    colour: null,
    ratedAfterSeason: null,
    localSeasonDates: [],
    tags: [],
    watchlistPosition: null,
    version: 1,
    ...values,
  });
  /** Without a day, the date is not known. */
  const viewing = (of: Stub, day: string | null, values: object = {}): Viewing => ({
    ...made(),
    stubId: of.id,
    seasonNumber: null,
    completed: true,
    rating: null,
    reaction: null,
    reasons: [],
    ...(day === null
      ? { watchedOn: null, datePrecision: 'unknown' }
      : { watchedOn: day, datePrecision: 'day' }),
    ...values,
  });
  const suggestion = (of: Title, values: Partial<Suggestion> = {}): Suggestion => ({
    ...made(),
    titleId: of.id,
    reason: 'You liked slow films',
    outcome: 'open',
    outcomeReason: null,
    ...values,
  });
  const tasteRule = (values: Partial<TasteRule> = {}): TasteRule => ({
    ...made(),
    kind: 'avoid',
    text: 'no talking animals',
    active: true,
    ...values,
  });

  /** The record as it is and as it is to be, either of which may be missing. */
  const change = <Entity extends Change['entity']>(
    entity: Entity,
    before: Extract<LibraryRecord, { entity: Entity }>['record'] | null,
    after: Extract<LibraryRecord, { entity: Entity }>['record'] | null,
  ): Change =>
    ({
      id: newId(),
      actor: 'assistant',
      clientId: 'example',
      clientName: 'Example',
      operation: 'example',
      createdAt: now(),
      entity,
      before,
      after,
    }) as Change;

  /** What a use case would write to put all of these into the library. */
  const creation = (parts: {
    title?: Title;
    stub?: Stub;
    viewings?: Viewing[];
    suggestions?: Suggestion[];
    tasteRules?: TasteRule[];
  }): Write => ({
    changes: [
      ...(parts.title ? [change('title', null, parts.title)] : []),
      ...(parts.stub ? [change('stub', null, parts.stub)] : []),
      ...(parts.viewings ?? []).map((each) => change('viewing', null, each)),
      ...(parts.suggestions ?? []).map((each) => change('suggestion', null, each)),
      ...(parts.tasteRules ?? []).map((each) => change('taste_rule', null, each)),
    ],
  });

  /** Changes a stub, as every write to it must, by moving its version on. */
  const edit = (before: Stub, values: Partial<Stub>): { after: Stub; change: Change } => {
    const after = { ...before, ...values, version: before.version + 1, updatedAt: now() };
    return { after, change: change('stub', before, after) };
  };

  return { newId, title, stub, viewing, suggestion, tasteRule, change, creation, edit };
}

export async function saveAll(library: Library, writes: readonly Write[]): Promise<void> {
  const saved = await library.save(writes);
  if (saved.outcome !== 'done' || saved.results.some((result) => !result.saved)) {
    throw new Error('The example was not saved');
  }
}
