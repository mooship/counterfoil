import * as fc from 'fast-check';
import { expect, test } from 'vitest';
import type { Cursor } from '#domain/page.ts';
import { createTestLibrary, owner } from './in-memory/use-cases.ts';
import type { RecordedChange } from './ports/change-log.ts';

const HISTORIES = 300;
/** Far more than any history here needs, so that only a circle reaches it. */
const MAX_UNDOS = 60;

const small = fc.nat(30);

const step = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('status' as const),
      which: small,
      status: fc.constantFrom('want', 'watched', 'dropped'),
    }),
  },
  // Few ratings, so that a title is often as it was before.
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('rate' as const),
      which: small,
      rating: fc.constantFrom(null, 7, 9),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('log' as const), which: small }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('remove' as const), which: small }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('suggest' as const), which: small }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('answer' as const), which: small }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('move' as const), which: small }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('add' as const), which: small }) },
  // Often of the last writes, so that undos are undone, and those too.
  { weight: 16, arbitrary: fc.record({ do: fc.constant('undo' as const), which: fc.nat(5) }) },
);
type Step = typeof step extends fc.Arbitrary<infer Value> ? Value : never;

function createHistory(seen: Set<string>) {
  const library = createTestLibrary();
  const { ports } = library;
  const titleIds: string[] = [];
  const wait = () => library.wait(1);
  const changes = async () => {
    const all: RecordedChange[] = [];
    let after: Cursor | undefined;
    do {
      const page = await ports.changeLog.listChanges({}, { limit: 100, after });
      all.push(...page.items);
      after = page.next ?? undefined;
    } while (after);
    return all;
  };
  /** Newest first. */
  const writeIds = async () => [...new Set((await changes()).map(({ writeId }) => writeId))];
  const add = async () => {
    const { id } = await library.addTitle({ name: `Invented ${titleIds.length + 1}` });
    titleIds.push(id);
  };

  /** What cannot be done as things are is refused and changes nothing. */
  async function take(wanted: Step) {
    wait();
    const titleId = titleIds[wanted.which % titleIds.length] as string;
    if (wanted.do === 'status') await library.update([{ titleId, status: wanted.status }], owner);
    if (wanted.do === 'rate') await library.update([{ titleId, rating: wanted.rating }], owner);
    if (wanted.do === 'log') await library.log([{ titleId, isRewatch: true }], owner);
    if (wanted.do === 'add') await add();
    if (wanted.do === 'suggest') {
      const reason = 'You liked slow films';
      await library.suggest([{ titleId, reason, despiteHistory: true }], owner);
    }
    if (wanted.do === 'move') await library.order({ titleIds: [titleId] }, owner);
    if (wanted.do === 'remove' || wanted.do === 'answer') {
      const [entry] = await ports.library.findEntries([titleId]);
      const viewingId = entry?.viewings[0]?.id;
      const suggestionId = entry?.suggestions.find(({ outcome }) => outcome === 'open')?.id;
      if (wanted.do === 'remove' && viewingId) await library.remove({ viewingId }, owner);
      if (wanted.do === 'answer' && suggestionId) {
        await library.resolve([{ suggestionId, outcome: 'dismissed' }], owner);
      }
    }
    if (wanted.do === 'undo') {
      const made = await writeIds();
      if (made.length === 0) return;
      await library.undoWrite(made[wanted.which % made.length] as string, owner);
    }
  }

  /**
   * Asks to undo one write, and does what each refusal says, until it is undone. One that
   * was undone before is followed only until the first undo that is accepted, or no name.
   */
  async function follow(writeId: string) {
    const wasUndone = (await changes()).some((each) => each.writeId === writeId && each.undoneAt);
    let asked = writeId;
    for (let tries = 0; tries < MAX_UNDOS; tries += 1) {
      wait();
      const before = await changes();
      const result = await library.undoWrite(asked, owner);
      const item = result.ok ? result.items[0] : undefined;
      if (!item) throw new Error('There is no answer');
      if (item.ok) {
        if (asked === writeId || wasUndone) return;
        asked = writeId;
        continue;
      }
      expect(item.code).toBe(wasUndone && asked === writeId ? 'already_undone' : 'newer_change');
      if (!item.blockedBy) {
        if (item.code === 'already_undone') return;
        // Nothing newer: an older suggestion is open, and answering it is what helps.
        const [other] = item.current.flatMap((each) =>
          each.entity === 'suggestion' && each.record.outcome === 'open' ? [each.record] : [],
        );
        expect(other).toBeDefined();
        wait();
        await library.resolve([{ suggestionId: other?.id, outcome: 'dismissed' }], owner);
        seen.add('an open suggestion is in the way');
        continue;
      }
      const { changeId } = item.blockedBy;
      const named = before.find(({ id }) => id === changeId);
      const own = before.filter((each) => each.writeId === asked);
      expect(named?.undoneAt).toBeNull();
      expect(own.filter(({ id }) => id >= changeId)).toEqual([]);
      asked = named?.writeId as string;
      seen.add(item.code);
      if (named?.operation === 'undo_change') seen.add('an undo is named');
      if (titleIds.length > 1) seen.add('among several titles');
    }
    throw new Error('The names go round in a circle');
  }

  /** What two requests at the same moment can leave: two open suggestions of the first title. */
  async function suggestTwiceAtOnce() {
    const item = { titleId: titleIds[0] as string, reason: 'You liked slow films' };
    const { save } = ports.library;
    ports.library.save = async (...writes) => {
      ports.library.save = save;
      await library.suggest([item], owner);
      return save(...writes);
    };
    await library.suggest([item], owner);
  }

  return { add, take, follow, writeIds, suggestTwiceAtOnce };
}

test('following the names always ends at an undo that is accepted', async () => {
  const seen = new Set<string>();
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.array(step, { minLength: 4, maxLength: 16 }),
      fc.array(small, { minLength: 8, maxLength: 8 }),
      async (titles, steps, targets) => {
        const history = createHistory(seen);
        for (let made = 0; made < titles; made += 1) await history.add();
        for (const wanted of steps) await history.take(wanted);
        for (const target of targets) {
          const made = await history.writeIds();
          await history.follow(made[target % made.length] as string);
        }
      },
    ),
    { numRuns: HISTORIES, seed: 175 },
  );
  // Nothing is shown by histories in which no name is ever given.
  expect([...seen].sort()).toEqual([
    'already_undone',
    'among several titles',
    'an undo is named',
    'newer_change',
  ]);
}, 30_000);

test('an older open suggestion is answered first, and then the undo is accepted', async () => {
  const seen = new Set<string>();
  const history = createHistory(seen);
  await history.add();
  await history.suggestTwiceAtOnce();
  await history.take({ do: 'answer', which: 0 });
  const [answer] = await history.writeIds();

  await history.follow(answer as string);

  expect([...seen]).toEqual(['an open suggestion is in the way']);
});
