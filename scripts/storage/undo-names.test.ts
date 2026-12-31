import * as fc from 'fast-check';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { acceptedIn, createUseCases, owner } from '#application/in-memory/use-cases.ts';
import type { RecordedChange } from '#application/ports/change-log.ts';
import type { Cursor } from '#domain/page.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';

const HISTORIES = 25;
/** Far more than any history here needs, so that only a circle reaches it. */
const MAX_UNDOS = 60;

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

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

async function createHistory(seen: Set<string>) {
  await local.empty();
  let time = Date.UTC(2026, 11, 24, 10);
  const ports = {
    ...createD1Storage(local.d1),
    newId: createTestIds(),
    now: () => new Date(time),
    hash: sha256,
    configuredTimeZone: 'UTC',
  };
  const useCases = createUseCases(ports);
  const titleIds: string[] = [];
  const wait = () => {
    time += 60_000;
  };
  const changes = async (): Promise<RecordedChange[]> => {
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
    const name = `Invented ${titleIds.length + 1}`;
    const added = await useCases.add({ kind: 'film', name, isDifferent: true }, owner);
    titleIds.push(acceptedIn(added).title?.id ?? '');
  };

  /** What cannot be done as things are is refused and changes nothing. */
  async function take(wanted: Step) {
    wait();
    const titleId = titleIds[wanted.which % titleIds.length] as string;
    if (wanted.do === 'status') await useCases.update([{ titleId, status: wanted.status }], owner);
    if (wanted.do === 'rate') await useCases.update([{ titleId, rating: wanted.rating }], owner);
    if (wanted.do === 'log') await useCases.log([{ titleId, isRewatch: true }], owner);
    if (wanted.do === 'add') await add();
    if (wanted.do === 'suggest') {
      const reason = 'You liked slow films';
      await useCases.suggest([{ titleId, reason, despiteHistory: true }], owner);
    }
    if (wanted.do === 'move') await useCases.order({ titleIds: [titleId] }, owner);
    if (wanted.do === 'remove' || wanted.do === 'answer') {
      const [entry] = await ports.library.findEntries([titleId]);
      const viewingId = entry?.viewings[0]?.id;
      const suggestionId = entry?.suggestions.find(({ outcome }) => outcome === 'open')?.id;
      if (wanted.do === 'remove' && viewingId) await useCases.remove({ viewingId }, owner);
      if (wanted.do === 'answer' && suggestionId) {
        await useCases.resolve([{ suggestionId, outcome: 'dismissed' }], owner);
      }
    }
    if (wanted.do === 'undo') {
      const made = await writeIds();
      if (made.length === 0) return;
      await useCases.undoWrite(made[wanted.which % made.length] as string, owner);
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
      const result = await useCases.undoWrite(asked, owner);
      const item = result.ok ? result.items[0] : undefined;
      if (!item) throw new Error('There is no answer');
      if (item.ok) {
        if (asked === writeId || wasUndone) return;
        asked = writeId;
        continue;
      }
      expect(item.code).toBe(wasUndone && asked === writeId ? 'already_undone' : 'newer_change');
      if (!item.blockedBy) {
        expect(item.code).toBe('already_undone');
        return;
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

  return { add, take, follow, writeIds };
}

test('following the names always ends at an undo that is accepted', async () => {
  const seen = new Set<string>();
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 3 }),
      fc.array(step, { minLength: 4, maxLength: 16 }),
      fc.array(small, { minLength: 8, maxLength: 8 }),
      async (titles, steps, targets) => {
        const history = await createHistory(seen);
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
}, 120_000);
