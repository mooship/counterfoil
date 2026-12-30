import { describe, expect, test } from 'vitest';
import { movesFor, orderWatchlistSchema, type Placed, WATCHLIST_STEP } from './order-watchlist.ts';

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
  if (!moves) throw new Error('Refused');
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
    ['no room', listOf(1, 2, 3, 9 * WATCHLIST_STEP)],
    ['ties', listOf(5, 5, 5, 9 * WATCHLIST_STEP)],
  ] as const)('with %s, pushes down only what follows', (_name, list) => {
    const moves = moved(list, [4], 1);

    expect(orderAfter(list, moves)).toEqual([1, 4, 2, 3].map(id));
    expect(moves.has(id(1))).toBe(false);
    expect([...moves.values()].every(Number.isSafeInteger)).toBe(true);
  });

  test('stops pushing where there is room again', () => {
    const list = listOf(1, 2, 9 * WATCHLIST_STEP, 10 * WATCHLIST_STEP, 11 * WATCHLIST_STEP);

    expect([...moved(list, [5], 1).keys()].sort()).toEqual([2, 5].map(id));
  });

  test('is refused if a title, or the one to go after, is not on the list', () => {
    expect(movesFor(spaced, { titleIds: [id(9)] })).toBeNull();
    expect(movesFor(spaced, { titleIds: [id(1)], after: id(9) })).toBeNull();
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
