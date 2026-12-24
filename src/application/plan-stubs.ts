import type { ItemReply } from '#domain/item-reply.ts';
import type { Stub } from '#domain/stub.ts';
import type { Viewing } from '#domain/viewing.ts';
import { accept, type Making, type PlannedItem, refuse } from './answer-request.ts';
import { canonicalJson } from './canonical-json.ts';
import type { Library, LibraryEntry, Write } from './ports/library.ts';

/** What the items for one title make of its stub, one after another. */
export type StubDraft = {
  readonly entry: LibraryEntry;
  stub: Stub;
  /** Whether the title had a stub, or an item has given it a status for a new one. */
  hasStatus: boolean;
  added: Viewing[];
};

/** What one item came to: an answer that needs no write, or a change to the draft. */
type Step = { reply: ItemReply } | { reply?: undefined; viewing?: Viewing; isRepeat?: boolean };

function draftOf(entry: LibraryEntry, { at, newId }: Making): StubDraft {
  const blank: Stub = {
    id: newId(),
    createdAt: at,
    updatedAt: at,
    titleId: entry.title.id,
    status: 'want',
    rating: null,
    reaction: null,
    whereWatched: null,
    colour: null,
    tags: [],
    version: 0,
  };
  return { entry, stub: entry.stub ?? blank, hasStatus: entry.stub !== null, added: [] };
}

/** The stub as it will be, and the write that makes it so if anything is different. */
function finish(
  { entry, stub: draft, added }: StubDraft,
  { at, change }: Making,
): { stub: Stub; write?: Write } {
  if (added.length === 0 && canonicalJson(draft) === canonicalJson(entry.stub)) {
    return { stub: draft };
  }
  const stub = { ...draft, version: draft.version + 1, updatedAt: at };
  const changes = [
    change('stub', entry.stub, stub),
    ...added.map((viewing) => change('viewing', null, viewing)),
  ];
  return { stub, write: { changes } };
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
    const { stub, write } = finished.get(step.draft) ?? finish(step.draft, make);
    finished.set(step.draft, { stub, ...(write && { write }) });
    const saved = write ? 'saved' : 'unchanged';
    return {
      reply: accept(step.isRepeat ? 'already_logged' : saved, [
        ...(step.viewing ? [{ entity: 'viewing', record: step.viewing } as const] : []),
        { entity: 'stub', record: stub },
      ]),
      write,
    };
  });
}
