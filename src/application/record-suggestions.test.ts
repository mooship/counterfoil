import { beforeEach, expect, test } from 'vitest';
import { recordSuggestionsSchema } from '#domain/record-suggestions.ts';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;
let titleId: string;

beforeEach(async () => {
  library = createTestLibrary();
  titleId = (await library.addTitle()).id;
});

const reason = 'You liked slow films';
const suggest = (fields: object = {}) => library.suggest([{ titleId, reason, ...fields }]);

async function answered(outcome: string, why?: string) {
  const { suggestion } = acceptedIn(await suggest({ despiteHistory: true }));
  library.wait(1);
  await library.resolve([{ suggestionId: suggestion?.id, outcome, reason: why }]);
  library.wait(1);
}

test('a suggestion is saved, open, with the reason', async () => {
  const { outcome, suggestion, writeId } = acceptedIn(await suggest());

  expect(outcome).toBe('saved');
  expect(suggestion).toMatchObject({ titleId, reason, outcome: 'open', outcomeReason: null });
  expect(writeId).not.toBeNull();
  expect((await library.entry(titleId))?.suggestions).toEqual([suggestion]);
  expect((await library.entry(titleId))?.stub).toBeNull();
});

test('a title with an open suggestion keeps it, and the reply names the reason not saved', async () => {
  const first = acceptedIn(await suggest()).suggestion;

  const same = acceptedIn(await suggest());
  const other = acceptedIn(await suggest({ reason: 'Another' }));

  expect(same).toMatchObject({ outcome: 'unchanged', notSaved: [], suggestion: first });
  expect(other).toMatchObject({ outcome: 'unchanged', notSaved: ['reason'], suggestion: first });
  expect((await library.entry(titleId))?.suggestions).toEqual([first]);
});

test('one batch makes one suggestion for a title', async () => {
  const result = await library.suggest([
    { titleId, reason },
    { titleId, reason: 'Another' },
  ]);

  expect(codesIn(result)).toEqual(['saved', 'unchanged']);
  expect(acceptedIn(result, 1).notSaved).toEqual(['reason']);
  expect((await library.entry(titleId))?.suggestions).toHaveLength(1);
});

test('what was turned down is refused, with what the owner said', async () => {
  await answered('dismissed', 'Too long');

  const refused = refusedIn(await suggest());

  expect(refused.code).toBe('dismissed_before');
  expect(refused.current).toEqual([
    {
      entity: 'suggestion',
      record: expect.objectContaining({ outcome: 'dismissed', outcomeReason: 'Too long' }),
    },
  ]);
});

test('it is suggested again only when asked despite that, and the old answer stays', async () => {
  await answered('dismissed', 'Too long');

  const saved = acceptedIn(await suggest({ despiteHistory: true }));
  // Whoever suggests it, or finds it suggested already, is told what was said before.
  const told = [{ outcome: 'open' }, { outcome: 'dismissed', outcomeReason: 'Too long' }];
  expect(saved.records).toMatchObject(told.map((record) => ({ record })));
  expect(acceptedIn(await suggest({ despiteHistory: true })).records).toMatchObject(
    told.map((record) => ({ record })),
  );

  expect((await library.entry(titleId))?.suggestions).toMatchObject([
    { outcome: 'dismissed', outcomeReason: 'Too long' },
    { outcome: 'open' },
  ]);
});

test('only the latest answer counts', async () => {
  await answered('dismissed');
  await answered('accepted');
  await library.update([{ titleId, status: 'want' }]);

  expect(codesIn(await suggest())).toEqual(['saved']);
});

test.each([
  ['watched', 'seen_before'],
  ['watching', 'seen_before'],
  ['paused', 'seen_before'],
  ['dropped', 'seen_before'],
])('a title that is %s is refused, with its stub', async (status, code) => {
  await library.update([{ titleId, status, rating: 3 }]);

  const refused = refusedIn(await suggest());

  expect(refused.code).toBe(code);
  expect(refused.current).toMatchObject([{ entity: 'stub', record: { status, rating: 3 } }]);
  expect(codesIn(await suggest({ despiteHistory: true }))).toEqual(['saved']);
});

test('a title on the watchlist may be suggested, and the reply shows its stub', async () => {
  await library.update([{ titleId, status: 'want' }]);

  expect(acceptedIn(await suggest()).stub).toMatchObject({ status: 'want' });
});

test('a title on the watchlist that has a viewing has been seen', async () => {
  await library.log([{ titleId, resultingStatus: 'want' }]);

  expect(refusedIn(await suggest()).code).toBe('seen_before');
});

test('a suggestion answered as already seen counts as seen', async () => {
  await answered('already_seen', 'Years ago');

  expect(refusedIn(await suggest())).toMatchObject({
    code: 'seen_before',
    current: [{ entity: 'suggestion', record: { outcomeReason: 'Years ago' } }],
  });
});

test('a title both turned down and seen says it was turned down, and shows both', async () => {
  await answered('dismissed');
  await library.update([{ titleId, status: 'dropped' }]);

  const refused = refusedIn(await suggest());

  expect(refused.code).toBe('dismissed_before');
  expect(refused.current.map(({ entity }) => entity)).toEqual(['suggestion', 'stub']);
});

test('a title that is not there is refused, and the rest are saved', async () => {
  const result = await library.suggest([
    { titleId: library.newId(), reason },
    { titleId, reason },
  ]);

  expect(codesIn(result)).toEqual(['title_not_found', 'saved']);
});

test('a batch holds 1 to 25, each with a title and a reason', () => {
  const item = { titleId: library.newId(), reason };
  const isRead = (suggestions: unknown[]) =>
    recordSuggestionsSchema.safeParse({ suggestions }).success;

  expect(isRead([item])).toBe(true);
  expect(isRead([])).toBe(false);
  expect(isRead(Array.from({ length: 26 }, () => item))).toBe(false);
  expect(isRead([{ titleId: item.titleId }])).toBe(false);
  expect(isRead([{ ...item, reason: 'x'.repeat(1001) }])).toBe(false);
  expect(isRead([{ ...item, outcome: 'accepted' }])).toBe(false);
});

test('already seen is not forgotten when a later suggestion gets another answer', async () => {
  await answered('already_seen', 'Years ago');
  await answered('dismissed', 'Not again');

  expect((await library.check([{ titleId }]))[0]).toMatchObject({ title: { isSeen: true } });
  expect(refusedIn(await suggest()).current).toMatchObject([
    { record: { outcome: 'dismissed' } },
    { record: { outcome: 'already_seen', outcomeReason: 'Years ago' } },
  ]);
});

test('a reason added to an old answer does not put it ahead of a newer one', async () => {
  await answered('accepted');
  const [first] = (await library.entry(titleId))?.suggestions ?? [];
  await library.update([{ titleId, status: 'want' }]);
  await answered('dismissed');
  await library.resolve([
    { suggestionId: first?.id, outcome: 'accepted', reason: 'Friends liked it' },
  ]);

  expect(refusedIn(await suggest()).code).toBe('dismissed_before');
});

test('an open suggestion of what has been seen since is refused like a new one', async () => {
  await suggest();
  await library.update([{ titleId, status: 'watched' }]);

  expect(refusedIn(await suggest()).code).toBe('seen_before');
  expect(codesIn(await suggest({ despiteHistory: true }))).toEqual(['unchanged']);
});

test('an acceptance is not shown as a reason against a title', async () => {
  await answered('accepted', 'Yes please');
  await library.update([{ titleId, status: 'watched' }]);

  expect(refusedIn(await suggest()).current.map(({ entity }) => entity)).toEqual(['stub']);
  const saved = acceptedIn(await suggest({ despiteHistory: true }));
  expect(saved.records.map(({ entity }) => entity)).toEqual(['suggestion', 'stub']);
});
