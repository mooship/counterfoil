import { beforeEach, expect, test } from 'vitest';
import { PROFILE_LIMITS, PROFILE_TEXT_LIMIT } from '#domain/taste-profile.ts';
import { acceptedIn, createTestLibrary } from './in-memory/use-cases.ts';

let library: ReturnType<typeof createTestLibrary>;

beforeEach(() => {
  library = createTestLibrary();
});

async function rated(name: string, rating: number | null, fields: object = {}) {
  const { id } = await library.addTitle({ name, year: 2001 });
  library.wait(1);
  await library.update([{ titleId: id, status: 'watched', rating, ...fields }]);
  library.wait(1);
  return id;
}

const none = { total: 0, items: [] };
const namesIn = ({ items }: { items: { name: string }[] }) => items.map(({ name }) => name);

test('an empty library has an empty profile', async () => {
  expect(await library.profile()).toEqual({
    liked: none,
    disliked: none,
    dropped: none,
    recentViewings: none,
    rules: none,
    dismissals: none,
  });
});

test('both extremes are given, most extreme first, with the reactions', async () => {
  const id = await rated('Eight', 8);
  await rated('Ten', 10, { reaction: 'The foghorn' });
  await rated('Seven', 7);
  await rated('Five', 5);
  await rated('Four', 4);
  await rated('One', 1, { reaction: 'Loud' });
  await rated('Unrated', null);

  const { liked, disliked } = await library.profile();

  expect([namesIn(liked), liked.total]).toEqual([['Ten', 'Eight'], 2]);
  expect([namesIn(disliked), disliked.total]).toEqual([['One', 'Four'], 2]);
  expect(liked.items[1]).toEqual({
    titleId: id,
    kind: 'film',
    name: 'Eight',
    year: 2001,
    status: 'watched',
    rating: 8,
    reaction: null,
    isReactionCut: false,
  });
  expect(liked.items[1]).not.toHaveProperty('reactionSeason');
  expect(liked.items[0]).toMatchObject({ reaction: 'The foghorn', isReactionCut: false });
});

test('drops come with the reaction that says why, the last changed first', async () => {
  await rated('First', 3, { status: 'dropped', reaction: 'Slow' });
  await rated('Second', null, { status: 'dropped' });

  const { dropped } = await library.profile();

  expect(dropped.total).toBe(2);
  expect(dropped.items).toMatchObject([
    { name: 'Second', rating: null, reaction: null },
    { name: 'First', rating: 3, reaction: 'Slow' },
  ]);
});

test('recent viewings are the dated ones, newest first', async () => {
  const { id } = await library.addTitle({ kind: 'series', name: 'Orchard Street' });
  await library.log([
    { titleId: id, seasonNumber: 1, watchedOn: '2020-01-01', datePrecision: 'day', rating: 6 },
    { titleId: id, seasonNumber: 2, watchedOn: '2021-01-01', datePrecision: 'year' },
    { titleId: id, seasonNumber: 3, reaction: 'No date' },
  ]);

  const { recentViewings } = await library.profile();

  expect(recentViewings.total).toBe(2);
  expect(recentViewings.items).toEqual([
    expect.objectContaining({ seasonNumber: 2, watchedOn: '2021-01-01', datePrecision: 'year' }),
    expect.objectContaining({ seasonNumber: 1, rating: 6, completed: true, titleId: id }),
  ]);
});

test('only active rules and dismissed suggestions are given', async () => {
  const { rule } = acceptedIn(await library.rule({ kind: 'avoid', text: 'no sequels' }));
  await library.rule({ kind: 'prefer', text: 'old films', active: false });
  const ids = [await library.addTitle({ name: 'No' }), await library.addTitle({ name: 'Open' })];
  const recorded = await library.suggest(ids.map(({ id }) => ({ titleId: id, reason: 'Slow' })));
  const { suggestion } = acceptedIn(recorded);
  library.wait(1);
  await library.resolve([
    { suggestionId: suggestion?.id, outcome: 'dismissed', reason: 'Too long' },
  ]);

  const { rules, dismissals } = await library.profile();

  expect(rules).toEqual({
    total: 1,
    items: [
      {
        id: rule?.id,
        kind: 'avoid',
        text: 'no sequels',
        lastWrittenBy: { actor: 'assistant', clientName: 'Example' },
      },
    ],
  });
  expect(dismissals).toEqual({
    total: 1,
    items: [
      {
        suggestionId: suggestion?.id,
        titleId: ids[0]?.id,
        kind: 'film',
        name: 'No',
        year: null,
        reason: 'Slow',
        isReasonCut: false,
        outcomeReason: 'Too long',
        isOutcomeReasonCut: false,
        answeredAt: library.ports.now(),
      },
    ],
  });
});

test('each list is capped, with a count of all there are', async () => {
  for (let place = 0; place < PROFILE_LIMITS.liked + 2; place += 1) {
    await rated(`Title ${place}`, 9);
  }

  const { liked } = await library.profile();

  expect(liked.items).toHaveLength(PROFILE_LIMITS.liked);
  expect(liked.total).toBe(PROFILE_LIMITS.liked + 2);
});

test('a long reaction is cut, without splitting a character, and says so', async () => {
  const long = `${'x'.repeat(PROFILE_TEXT_LIMIT - 1)}🐌 and more`;
  await rated('Long', 9, { reaction: long });

  const [item] = (await library.profile()).liked.items;

  expect(item).toMatchObject({
    reaction: 'x'.repeat(PROFILE_TEXT_LIMIT - 1),
    isReactionCut: true,
  });
});

test('nothing is averaged or inferred: each list holds only what was said', async () => {
  await rated('Ten', 10);

  const profile = await library.profile();

  expect(Object.keys(profile).sort()).toEqual([
    'disliked',
    'dismissals',
    'dropped',
    'liked',
    'recentViewings',
    'rules',
  ]);
  expect(JSON.stringify(profile)).not.toMatch(/average|score|favourite|genre/i);
});

test('a dismissal that was replaced by a later acceptance is not given, nor counted twice', async () => {
  const twice = await library.addTitle({ name: 'Twice' });
  const taken = await library.addTitle({ name: 'Taken' });
  for (const [{ id }, outcome] of [
    [twice, 'dismissed'],
    [twice, 'dismissed'],
    [taken, 'dismissed'],
    [taken, 'accepted'],
  ] as const) {
    const recorded = await library.suggest([{ titleId: id, reason: 'Slow', despiteHistory: true }]);
    library.wait(1);
    await library.resolve([{ suggestionId: acceptedIn(recorded).suggestion?.id, outcome }]);
    library.wait(1);
  }

  const { dismissals } = await library.profile();

  expect([namesIn(dismissals), dismissals.total]).toEqual([['Twice'], 1]);
});

test('a drop has the reaction of the stub, or else of the latest viewing that has one', async () => {
  const { id } = await library.addTitle({ kind: 'series', name: 'Orchard Street' });
  await library.log([
    { titleId: id, seasonNumber: 1, reaction: 'Fine' },
    { titleId: id, seasonNumber: 2, rating: 2, reaction: 'Too slow', resultingStatus: 'dropped' },
    { titleId: id, seasonNumber: 3 },
  ]);

  const { dropped, disliked } = await library.profile();

  expect(dropped.items).toMatchObject([{ reaction: 'Too slow', reactionSeason: 2 }]);
  expect(disliked).toEqual(none);

  await library.update([{ titleId: id, reaction: 'Gave up' }]);
  expect((await library.profile()).dropped.items).toMatchObject([
    { reaction: 'Gave up', reactionSeason: null },
  ]);
});

test('long reasons are cut too, and say so', async () => {
  const long = 'x'.repeat(PROFILE_TEXT_LIMIT + 1);
  const { id } = await library.addTitle({ name: 'No' });
  const recorded = await library.suggest([{ titleId: id, reason: long }]);
  await library.resolve([
    { suggestionId: acceptedIn(recorded).suggestion?.id, outcome: 'dismissed', reason: long },
  ]);

  const [item] = (await library.profile()).dismissals.items;

  expect(PROFILE_TEXT_LIMIT).toBe(150);
  expect(item).toMatchObject({
    reason: long.slice(1),
    isReasonCut: true,
    outcomeReason: long.slice(1),
    isOutcomeReasonCut: true,
  });
});
