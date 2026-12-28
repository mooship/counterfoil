import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { acceptedIn, codesIn, createUseCases } from '#application/in-memory/use-cases.ts';
import { MAX_SEARCHED_VIEWINGS } from '#application/ports/library.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

function createActor(d1: D1Database) {
  let time = Date.UTC(2026, 11, 24, 10);
  const ports = {
    ...createD1Storage(d1),
    newId: createTestIds(),
    now: () => new Date(time),
    hash: sha256,
    configuredTimeZone: 'UTC',
  };
  return {
    ...createUseCases(ports),
    ports,
    wait: () => {
      time += 60_000;
    },
  };
}

/** The most room a reaction can take: 4,000 characters of three bytes each. */
const longReaction = (start: string) => start.padEnd(4000, '東');
/** What D1 documents for one value. The local one takes a few times as much. */
const LARGEST_VALUE = 2_000_000;

const orderOf = (seasonNumber: number) => String(seasonNumber).padStart(12, '0');

/** Adds them in one go. With the trigger in place, each would write the whole index row again. */
async function addViewings(d1: D1Database, stubId: string, count: number): Promise<void> {
  const name = 'viewings_search_insert';
  const trigger = await d1
    .prepare('SELECT sql FROM sqlite_master WHERE name = ?')
    .bind(name)
    .first<string>('sql');
  if (!trigger) throw new Error(`There is no trigger called ${name}`);
  const rows = Array.from({ length: count }, (_, place) =>
    d1
      .prepare(
        `INSERT INTO viewings (id, stub_id, season_number, date_precision, completed, reaction, created_at, updated_at)
        VALUES (?, ?, ?, 'unknown', 1, ?, 1, 1)`,
      )
      .bind(
        `01900000-0000-7000-8000-${orderOf(place + 1)}`,
        stubId,
        place + 1,
        longReaction(`word${place + 1} `),
      ),
  );
  await d1.batch([d1.prepare(`DROP TRIGGER ${name}`), ...rows, d1.prepare(trigger)]);
}

test('a title with more reactions than fit in one value takes another, a change and an undo', async () => {
  const actor = createActor(local.d1);
  const { library, changeLog } = actor.ports;
  const { title } = acceptedIn(await actor.add({ kind: 'series', name: 'Orchard Street' }));
  const titleId = title?.id ?? '';
  const { stub } = acceptedIn(await actor.update([{ titleId, status: 'watching' }]));
  const count = 750;
  await addViewings(local.d1, stub?.id ?? '', count);
  const isFound = async (text: string) =>
    (await library.listStubs({ text }, { limit: 1 }, '2026-12-27')).items.length === 1;

  actor.wait();
  const logged = await actor.log([{ titleId, seasonNumber: 999, reaction: 'The foghorn' }]);
  expect(codesIn(logged)).toEqual(['saved']);
  const [change] = (await changeLog.listChanges({}, { limit: 1 })).items;
  expect(await isFound('foghorn')).toBe(true);
  // The newest are found, and what is left out is the oldest.
  expect(await isFound(`word${count}`)).toBe(true);
  expect(await isFound(`word${count - MAX_SEARCHED_VIEWINGS + 2}`)).toBe(true);
  expect(await isFound(`word${count - MAX_SEARCHED_VIEWINGS + 1}`)).toBe(false);

  const indexed = await local.d1
    .prepare(
      `SELECT length(CAST(names || alternative_names || reactions || tags AS blob)) AS bytes
      FROM (SELECT names, coalesce(alternative_names, '') AS alternative_names, reactions,
        coalesce(tags, '') AS tags FROM title_search)`,
    )
    .first<number>('bytes');
  // With room for the longest names and tags, which are 155,000 bytes.
  expect(indexed).toBeLessThan(LARGEST_VALUE - 155_000);

  actor.wait();
  expect(codesIn(await actor.undo(change?.id ?? ''))).toEqual(['saved']);
  expect(await isFound('foghorn')).toBe(false);
  expect(codesIn(await actor.update([{ titleId, reaction: 'Overall, warm' }]))).toEqual(['saved']);
  expect(await isFound('overall')).toBe(true);
}, 60_000);
