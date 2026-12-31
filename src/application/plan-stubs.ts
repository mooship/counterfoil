import type { ItemReply } from '#domain/item-reply.ts';
import { positionAfter } from '#domain/order-watchlist.ts';
import { ratedAfterSeason } from '#domain/season-progress.ts';
import type { Status } from '#domain/status.ts';
import type { Stub } from '#domain/stub.ts';
import type { Title } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import { joiningPosition } from '#domain/watchlist-place.ts';
import { type Accepted, accept, type Making, type PlannedItem, refuse } from './answer-request.ts';
import { canonicalJson } from './canonical-json.ts';
import type { Library, LibraryEntry, Write } from './ports/library.ts';

/** What the items for one title make of its stub, one after another. */
export type StubDraft = {
  readonly entry: LibraryEntry;
  stub: Stub;
  /** Whether the title had a stub, or an item has given it a status for a new one. */
  hasStatus: boolean;
  /** Whether an item said what the status is, which beats any that is worked out. */
  isStatusSaid: boolean;
  /** All the viewings of the title, with those that items added or finished. */
  viewings: Viewing[];
};

/** What one item came to. */
type Step =
  /** An answer that does not depend on what the other items do. */
  | { reply: ItemReply }
  /** The caller has seen an older stub, and is to be told how it is after this request. */
  | { reply?: undefined; isStale: true }
  /** The draft has what the item asked for, except for what `notSaved` finds at the end. */
  | {
      reply?: undefined;
      isStale?: false;
      /** Those of the viewings to show with the reply. */
      viewingIds?: readonly string[];
      isRepeat?: boolean;
      filled?: Accepted['filled'];
      notSaved?: (viewing: Viewing, stub: Stub) => Accepted['notSaved'];
    };

function draftOf(entry: LibraryEntry, { at, newId }: Making): StubDraft {
  const blank: Stub = {
    id: newId(),
    createdAt: at,
    updatedAt: at,
    titleId: entry.title.id,
    status: 'want',
    rating: null,
    reaction: null,
    reasons: [],
    whereWatched: null,
    colour: null,
    ratedAfterSeason: null,
    localSeasonDates: [],
    tags: [],
    watchlistPosition: null,
    version: 0,
  };
  return {
    entry,
    stub: entry.stub ?? blank,
    hasStatus: entry.stub !== null,
    isStatusSaid: false,
    viewings: entry.viewings,
  };
}

/** The stub as it will be, and the write that makes it so if anything is different. */
function finish(
  { entry, stub: draft, hasStatus, viewings }: StubDraft,
  { at, change }: Making,
  /** Among the titles of the request, for the order of those that join the watchlist. */
  place: number,
): { stub: Stub; write?: Write } {
  const changed = viewings.filter((viewing) => !entry.viewings.includes(viewing));
  const { kind } = entry.title;
  const marker = ratedAfterSeason({ kind, before: entry.stub, after: draft, viewings });
  const joinsAt = joiningPosition(at, place);
  const watchlistPosition = positionAfter(entry.stub, draft, joinsAt);
  const marked = { ...draft, ratedAfterSeason: marker, watchlistPosition };
  const isSame = !hasStatus || canonicalJson(marked) === canonicalJson(entry.stub);
  if (changed.length === 0 && isSame) {
    return { stub: marked };
  }
  const stub = { ...marked, version: draft.version + 1, updatedAt: at };
  const changes = [
    change('stub', entry.stub, stub),
    ...changed.map((viewing) =>
      change('viewing', entry.viewings.find(({ id }) => id === viewing.id) ?? null, viewing),
    ),
  ];
  return { stub, write: { changes } };
}

/** The stub of a title that is made in the same write, with the status that was said of it. */
export function firstStub(title: Title, status: Status, make: Making) {
  const draft = draftOf({ title, stub: null, viewings: [], suggestions: [] }, make);
  draft.stub = { ...draft.stub, status };
  draft.hasStatus = true;
  return finish(draft, make, 0);
}

/**
 * Plans a batch of items that each change the stub of a title. Those for the same title
 * are written together, because a save may write to a record only once.
 */
export async function planStubs<Item extends { titleId: string }>(
  library: Library,
  items: readonly Item[],
  make: Making,
  take: (item: Item, draft: StubDraft) => Step,
): Promise<PlannedItem[]> {
  const titleIds = [...new Set(items.map(({ titleId }) => titleId))];
  const drafts = new Map(
    (await library.findEntries(titleIds)).flatMap((entry) =>
      entry ? [[entry.title.id, draftOf(entry, make)] as const] : [],
    ),
  );
  const steps = items.map((item) => {
    const draft = drafts.get(item.titleId);
    return draft ? { draft, ...take(item, draft) } : { reply: refuse('title_not_found') };
  });

  const finished = new Map<StubDraft, ReturnType<typeof finish>>();
  return steps.map((step) => {
    if (step.reply) return { reply: step.reply };
    const { stub, write } = finished.get(step.draft) ?? finish(step.draft, make, finished.size);
    finished.set(step.draft, { stub, ...(write && { write }) });
    const { hasStatus, viewings } = step.draft;
    const stubRecord = { entity: 'stub', record: stub } as const;
    if (step.isStale) {
      return { reply: refuse('conflict', hasStatus ? [stubRecord] : []), write };
    }
    const saved = write ? 'saved' : 'unchanged';
    const shown = viewings.filter(({ id }) => step.viewingIds?.includes(id));
    const records = shown.map((record) => ({ entity: 'viewing', record }) as const);
    const notSaved = shown.flatMap((viewing) => step.notSaved?.(viewing, stub) ?? []);
    const outcome = step.isRepeat ? 'already_logged' : saved;
    const former = step.draft.entry.stub?.status ?? null;
    const formerStatus = outcome === 'saved' && former !== stub.status ? former : null;
    return {
      reply: accept(outcome, [...records, stubRecord], {
        filled: step.filled ?? [],
        notSaved,
        formerStatus,
      }),
      write,
    };
  });
}
