import { describe, expect, test } from 'vitest';
import {
  movesFor,
  type OrderWatchlist,
  orderWatchlistSchema,
  type Placed,
} from './order-watchlist.ts';
import { positionOf, WATCHLIST_STEP } from './watchlist-place.ts';

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

const listOf = (...positions: number[]): Placed[] =>
  positions.map((position, place) => ({ titleId: id(place + 1), position }));

/** The IDs in the order that the list has once moved. */
function orderAfter(list: readonly Placed[], moves: ReadonlyMap<string, number>): string[] {
  return list
    .map(({ titleId, position }) => ({ titleId, position: moves.get(titleId) ?? position }))
    .sort((one, other) => one.position - other.position || (one.titleId < other.titleId ? -1 : 1))
    .map(({ titleId }) => titleId);
}

function moved(list: readonly Placed[], ends: number[], to?: number) {
  const moves = movesFor(list, { titleIds: ends.map(id), after: to === undefined ? to : id(to) });
  if (!moves || typeof moves === 'string') throw new Error('Refused');
  return moves;
}

describe('moving titles on the watchlist', () => {
  const spaced = listOf(1_000_000, 2_000_000, 3_000_000, 4_000_000);

  test.each([
    ['to the top', [3], undefined, [3, 1, 2, 4]],
    ['between two', [4], 1, [1, 4, 2, 3]],
    ['to the end', [1], 4, [2, 3, 4, 1]],
    ['several at once, in the order given', [4, 2], 1, [1, 4, 2, 3]],
  ] as const)('%s writes only what was named', (_name, ends, to, wanted) => {
    const moves = moved(spaced, [...ends], to);

    expect(orderAfter(spaced, moves)).toEqual(wanted.map(id));
    expect([...moves.keys()].sort()).toEqual(ends.map(id).sort());
  });

  test('writes nothing for what is in its place already', () => {
    expect(moved(spaced, [1]).size).toBe(0);
    expect(moved(spaced, [2, 3], 1).size).toBe(0);
  });

  test.each([
    ['a single one in the middle of the gap', [4], [2_500_000]],
    ['several evenly over it', [4, 3], [3_000_000, 4_000_000]],
  ] as const)('puts %s', (_name, ends, positions) => {
    const list = listOf(1_000_000, 2_000_000, 3_000_000, 4_000_000, 5_000_000);

    expect([...moved(list, [...ends], 2).values()]).toEqual(positions);
  });

  test.each([
    ['no room', listOf(1, 2, 3, 9 * WATCHLIST_STEP)],
    ['ties', listOf(5, 5, 5, 9 * WATCHLIST_STEP)],
  ] as const)('with %s, makes some and keeps the order', (_name, list) => {
    const moves = moved(list, [4], 2);

    expect(orderAfter(list, moves)).toEqual([1, 2, 4, 3].map(id));
    expect([...moves.values()].every(Number.isSafeInteger)).toBe(true);
  });

  test('takes the shortest run below that has ample room, and spreads it evenly', () => {
    const list = listOf(1_000_000, 1_000_001, 1_009_000, 1_010_000);

    expect([...moved(list, [4], 1)]).toEqual([
      [id(4), 1_003_000],
      [id(2), 1_006_000],
    ]);
  });

  test('makes room above where the titles below are packed', () => {
    const packed = Array.from({ length: 40 }, (_, place) => 2_000_001 + place);
    const list = listOf(1_000_000, 2_000_000, ...packed);

    const moves = moved(list, [42], 2);

    expect([...moves.keys()].sort()).toEqual([2, 42].map(id));
    expect(orderAfter(list, moves).slice(0, 4)).toEqual([1, 2, 42, 3].map(id));
  });

  test('writes no more than one write can hold', () => {
    const tied = (count: number) => listOf(...Array.from({ length: count }, () => 5));

    // Among equal places, as an import can make, room is found only at an end of them.
    const near = movesFor(tied(200), { titleIds: [id(200)], after: id(30) });
    expect(near).toHaveProperty('size', 31);
    expect(movesFor(tied(200), { titleIds: [id(200)], after: id(100) })).toBe('too_many_to_move');
    // To the top or to the end there is room, however many are tied.
    expect(movesFor(tied(200), { titleIds: [id(200)] })).toHaveProperty('size', 1);
    expect(movesFor(tied(200), { titleIds: [id(1)], after: id(200) })).toHaveProperty('size', 1);
  });

  test('a date far ahead gives a place that can still be moved past', () => {
    const made = { watchlistPosition: null, createdAt: new Date('2300-01-01T00:00:00Z') };
    const last = { titleId: id(1), position: positionOf(made) };

    const moves = moved([last, { titleId: id(2), position: last.position }], [1], 2);

    expect([...moves.values()].every(Number.isSafeInteger)).toBe(true);
  });

  test('is refused if a title, or the one to go after, is not on the list', () => {
    expect(movesFor(spaced, { titleIds: [id(9)] })).toBe('not_on_watchlist');
    expect(movesFor(spaced, { titleIds: [id(1)], after: id(9) })).toBe('not_on_watchlist');
  });

  test('takes 1 to 25 titles, each once, and none after itself', () => {
    const ids = Array.from({ length: 26 }, (_, place) => id(place + 1));
    for (const input of [
      { titleIds: [] },
      { titleIds: ids },
      { titleIds: [id(1), id(1)] },
      { titleIds: [id(1)], after: id(1) },
    ]) {
      expect(orderWatchlistSchema.safeParse(input).success).toBe(false);
    }
    expect(orderWatchlistSchema.safeParse({ titleIds: ids.slice(1), after: id(1) }).success).toBe(
      true,
    );
  });
});

/** Numbers that are the same on every run. */
function seeded(seed: number) {
  let last = seed;
  return (below: number) => {
    last = (last * 48_271) % 2_147_483_647;
    return last % below;
  };
}

/** As the migration leaves a list, and as the app adds to one: singly, and 25 in one request. */
const lists = {
  migrated: () => listOf(...Array.from({ length: 60 }, (_, place) => (place + 1) * 1_000_000)),
  added: () =>
    listOf(
      ...Array.from({ length: 60 }, (_, place) =>
        place < 10 || place >= 35 ? (place + 1) * 1_000_000_000 : 20_000_000_000 + place,
      ),
    ),
};

type Pick = (list: readonly Placed[], next: (below: number) => number) => OrderWatchlist;

/** Any titles of the list but the one to go after. */
function anyOf(list: readonly Placed[], next: (below: number) => number, count: number) {
  const ids = new Set<string>();
  while (ids.size < count) ids.add((list[next(list.length)] as Placed).titleId);
  return [...ids];
}

const behind = (place: number, count: number): Pick => {
  let after = '';
  return (list, next) => {
    after ||= (list[place] as Placed).titleId;
    return { titleIds: anyOf(list, next, count).filter((each) => each !== after), after };
  };
};

const patterns: [string, number, () => Pick][] = [
  ['the same title, near the start', 1500, () => behind(0, 1)],
  ['the same title, near the end', 1500, () => behind(58, 1)],
  ['the top', 200, () => (list, next) => ({ titleIds: anyOf(list, next, 1) })],
  [
    'anywhere',
    600,
    () => (list, next) => {
      const [title = '', after] = anyOf(list, next, 2);
      return { titleIds: [title], after };
    },
  ],
  ['batches behind one title', 100, () => behind(20, 25)],
];

describe.each(Object.entries(lists))('a list as %s, moved again and again', (_name, make) => {
  test.each(patterns)('%s: never refused, and always in order', (_pattern, times, picker) => {
    const next = seeded(159);
    const pick = picker();
    let list = make();

    for (let time = 0; time < times; time += 1) {
      const input = pick(list, next);
      const moves = movesFor(list, input);
      if (typeof moves === 'string') throw new Error(`Move ${time + 1} was ${moves}`);
      const rest = list.map((e) => e.titleId).filter((each) => !input.titleIds.includes(each));
      const at = input.after === undefined ? 0 : rest.indexOf(input.after) + 1;

      const order = orderAfter(list, moves);

      expect(order).toEqual([...rest.slice(0, at), ...input.titleIds, ...rest.slice(at)]);
      const placed = new Map(list.map((e) => [e.titleId, moves.get(e.titleId) ?? e.position]));
      list = order.map((titleId) => ({ titleId, position: placed.get(titleId) as number }));
      // The moved ones, and the run that made room for them.
      expect(moves.size).toBeLessThanOrEqual(input.titleIds.length + 30);
    }
  });
});
