import { beforeEach, expect, test } from 'vitest';
import { resolveSuggestionsSchema } from '#domain/resolve-suggestions.ts';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';
import { wordsOf } from './refusals.ts';

let library: ReturnType<typeof createTestLibrary>;
let titleId: string;
let suggestionId: string;

async function suggested(of: string) {
  const { suggestion } = acceptedIn(
    await library.suggest([{ titleId: of, reason: 'Slow', despiteHistory: true }]),
  );
  return suggestion?.id ?? '';
}

beforeEach(async () => {
  library = createTestLibrary();
  titleId = (await library.addTitle()).id;
  suggestionId = await suggested(titleId);
  library.wait(1);
});

const resolve = (fields: object) => library.resolve([{ suggestionId, ...fields }]);
const lastChange = async () => (await library.changes())[0]?.id ?? '';

test('accepting puts the title on the watchlist, in the same write', async () => {
  const before = await library.entry(titleId);
  const accepted = acceptedIn(await resolve({ outcome: 'accepted' }));

  expect(accepted.suggestion).toMatchObject({ outcome: 'accepted', outcomeReason: null });
  expect(accepted.stub).toMatchObject({ status: 'want', rating: null, version: 1 });
  const own = (await library.changes()).filter(({ writeId }) => writeId === accepted.writeId);
  expect(own.map(({ entity }) => entity).sort()).toEqual(['stub', 'suggestion']);

  await library.undo(await lastChange());
  expect(await library.entry(titleId)).toEqual(before);
});

test('accepting leaves a stub that is there as it is', async () => {
  const { stub } = acceptedIn(await library.update([{ titleId, status: 'dropped' }]));

  expect(acceptedIn(await resolve({ outcome: 'accepted' })).stub).toEqual(stub);
});

test.each(['dismissed', 'already_seen'])(
  '%s keeps the reason and makes no stub, as nothing is known of a viewing',
  async (outcome) => {
    const { suggestion, stub } = acceptedIn(await resolve({ outcome, reason: 'Too long' }));

    expect(suggestion).toMatchObject({ outcome, outcomeReason: 'Too long' });
    expect(stub).toBeUndefined();
    expect(await library.entry(titleId)).toMatchObject({ stub: null, viewings: [] });
  },
);

test('the same answer again changes nothing, but may add a reason that was not given', async () => {
  await resolve({ outcome: 'dismissed' });

  expect(codesIn(await resolve({ outcome: 'dismissed' }))).toEqual(['unchanged']);
  const added = acceptedIn(await resolve({ outcome: 'dismissed', reason: 'Too long' }));
  expect(added).toMatchObject({ outcome: 'saved', suggestion: { outcomeReason: 'Too long' } });
  expect(codesIn(await resolve({ outcome: 'dismissed', reason: 'Too long' }))).toEqual([
    'unchanged',
  ]);
});

test.each([{ outcome: 'accepted' }, { outcome: 'dismissed', reason: 'Something else' }])(
  'another answer, %o, is refused with the one there is',
  async (another) => {
    await resolve({ outcome: 'dismissed', reason: 'Too long' });

    expect(refusedIn(await resolve(another))).toMatchObject({
      code: 'already_resolved',
      current: [{ entity: 'suggestion', record: { outcomeReason: 'Too long' } }],
    });
  },
);

test('an answer is replaced only when that is said, and then its reason goes too', async () => {
  await resolve({ outcome: 'dismissed', reason: 'Too long' });

  const replaced = acceptedIn(await resolve({ outcome: 'accepted', replace: true }));

  expect(replaced.suggestion).toMatchObject({ outcome: 'accepted', outcomeReason: null });
  expect(replaced.stub).toMatchObject({ status: 'want' });
});

test('one suggestion answered twice in a batch is judged in turn', async () => {
  const result = await library.resolve([
    { suggestionId, outcome: 'accepted' },
    { suggestionId, outcome: 'accepted' },
    { suggestionId, outcome: 'dismissed' },
  ]);

  expect(codesIn(result)).toEqual(['saved', 'unchanged', 'already_resolved']);
});

test('two suggestions of one title, both accepted, make one stub', async () => {
  const ids = await twin();

  const result = await library.resolve(
    ids.map((id) => ({ suggestionId: id, outcome: 'accepted' })),
  );

  expect(codesIn(result)).toEqual(['saved', 'saved']);
  expect((await library.entry(titleId))?.stub).toMatchObject({ status: 'want' });
});

test('a suggestion that is not there is refused', async () => {
  const result = await library.resolve([
    { suggestionId: library.newId(), outcome: 'dismissed' },
    { suggestionId, outcome: 'dismissed' },
  ]);

  expect(codesIn(result)).toEqual(['suggestion_not_found', 'saved']);
});

test('an answer that loses a race is refused with the current records', async () => {
  const { save } = library.ports.library;
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = save;
    await resolve({ outcome: 'dismissed' });
    return save(...writes);
  };

  expect(refusedIn(await resolve({ outcome: 'accepted' }))).toMatchObject({
    code: 'conflict',
    current: [{ entity: 'suggestion', record: { outcome: 'dismissed' } }],
  });
});

test('a batch holds 1 to 25 answers, none of which is open', () => {
  const item = { suggestionId, outcome: 'accepted' };
  const isRead = (suggestions: unknown[]) =>
    resolveSuggestionsSchema.safeParse({ suggestions }).success;

  expect(isRead([item])).toBe(true);
  expect(isRead([])).toBe(false);
  expect(isRead(Array.from({ length: 26 }, () => item))).toBe(false);
  expect(isRead([{ ...item, outcome: 'open' }])).toBe(false);
});

test('every reply shows the records as they are once the whole request is done', async () => {
  const other = await (async () => {
    await resolve({ outcome: 'dismissed' });
    return suggested(titleId);
  })();

  const result = await library.resolve([
    { suggestionId, outcome: 'dismissed', reason: 'Too long' },
    { suggestionId: other, outcome: 'accepted' },
    { suggestionId, outcome: 'already_seen', replace: true },
  ]);

  for (const place of [0, 2]) {
    expect(acceptedIn(result, place)).toMatchObject({
      suggestion: { outcome: 'already_seen' },
      stub: { status: 'want' },
    });
  }
});

/** A second open suggestion of the title, which only two requests at once can make. */
async function twin(): Promise<[string, string]> {
  const [first] = (await library.entry(titleId))?.suggestions ?? [];
  if (!first) throw new Error('There is no suggestion');
  const second = { ...first, id: library.newId() };
  await library.ports.library.save([
    {
      changes: [
        {
          id: library.newId(),
          actor: 'owner',
          clientId: null,
          clientName: null,
          operation: 'example',
          createdAt: library.ports.now(),
          entity: 'suggestion',
          before: null,
          after: second,
        },
      ],
    },
  ]);
  return [first.id, second.id];
}

test('undoing an answer does not reopen a suggestion beside an open one', async () => {
  await resolve({ outcome: 'dismissed' });
  const dismissal = await lastChange();
  library.wait(1);
  const newer = await suggested(titleId);

  expect(refusedIn(await library.undo(dismissal))).toMatchObject({
    code: 'newer_change',
    current: [{ entity: 'suggestion', record: { id: newer, outcome: 'open' } }],
    blockedBy: { operation: 'record_suggestions' },
  });
});

test('two acceptances that share a new stub are both refused if one loses a race', async () => {
  const [first, second] = await twin();
  const { save } = library.ports.library;
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = save;
    await library.resolve([{ suggestionId: first, outcome: 'dismissed' }]);
    return save(...writes);
  };

  const result = await library.resolve(
    [first, second].map((id) => ({ suggestionId: id, outcome: 'accepted' })),
  );

  expect(codesIn(result)).toEqual(['conflict', 'conflict']);
  expect((await library.entry(titleId))?.stub).toBeNull();
});

test.each(['answering', 'undoing'])(
  '%s the other open suggestion lets an acceptance be undone, as the refusal says',
  async (way) => {
    const [first, second] = await twin();
    const creation = await lastChange();
    library.wait(1);
    await library.resolve([{ suggestionId: first, outcome: 'accepted' }]);
    const acceptance = await lastChange();

    expect(refusedIn(await library.undo(acceptance))).toMatchObject({
      code: 'newer_change',
      current: [{ entity: 'suggestion', record: { id: second, outcome: 'open' } }],
      // It is older than the acceptance, so no change is named, and the next step says what helps.
      blockedBy: null,
    });
    expect(wordsOf(refusedIn(await library.undo(acceptance))).nextStep).toContain(
      'Answer the open suggestion for this title first',
    );
    library.wait(1);
    if (way === 'answering') {
      await library.resolve([{ suggestionId: second, outcome: 'dismissed' }]);
    } else {
      await library.undo(creation);
    }

    expect(codesIn(await library.undo(acceptance))).toEqual(['saved']);
  },
);
