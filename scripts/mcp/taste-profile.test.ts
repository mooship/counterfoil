import { afterAll, beforeAll, expect, test } from 'vitest';
import type { readTasteProfile } from '#application/read-taste-profile.ts';
import { getTasteProfileTool } from '#mcp/get-taste-profile.ts';
import type { McpPorts } from '#mcp/tool.ts';
import { openDatabase } from '../sign-in/instance.ts';
import { createExamples, saveAll } from '../storage/examples.ts';
import { createD1Storage } from '../storage/storage-under-test.ts';

let database: Awaited<ReturnType<typeof openDatabase>>;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());

/** The longest reaction that there can be. */
const said = 'Loved the slow first half and the sound of it. '.repeat(100).slice(0, 4000);
/*
 * As many characters as each may be, which is little more than they are. One more item in
 * each list, or longer reactions, goes over.
 */
const DATA_CEILING = 22_000;
const TEXT_CEILING = 14_000;

test('the taste profile of a library of 1,000 titles is small, however much was said', async () => {
  const make = createExamples();
  const writes = Array.from({ length: 1000 }, (_, place) => {
    const title = make.title({ name: `An invented title, number ${place}` });
    const stub = make.stub(title, {
      status: place % 9 === 0 ? 'dropped' : 'watched',
      rating: (place % 10) + 1,
      reaction: said,
    });
    const day = `2025-${String((place % 12) + 1).padStart(2, '0')}-10`;
    const viewings = [make.viewing(stub, day, { rating: (place % 10) + 1, reaction: said })];
    const reason = said.slice(0, 1000);
    const suggestions =
      place % 10 === 0
        ? [make.suggestion(title, { reason, outcome: 'dismissed', outcomeReason: reason })]
        : [];
    return make.creation({ title, stub, viewings, suggestions });
  });
  const rules = Array.from({ length: 20 }, () => make.tasteRule({ text: said.slice(0, 100) }));
  const { library, taste } = createD1Storage(database.d1);
  for (let start = 0; start < writes.length; start += 250) {
    await saveAll(library, writes.slice(start, start + 250));
  }
  await saveAll(library, [make.creation({ tasteRules: rules })]);

  const answer = await getTasteProfileTool.call(
    { taste } as unknown as McpPorts,
    {
      app: { clientId: 'app', clientName: 'App', begunAt: new Date(0), scopes: ['library:read'] },
      note: () => {},
    },
    {},
    new AbortController().signal,
  );

  const profile = answer.structuredContent as Awaited<ReturnType<typeof readTasteProfile>>;
  const { rules: kept, ...lists } = profile;
  expect(kept.items).toHaveLength(20);
  for (const { total, items } of Object.values(lists)) {
    expect(total).toBeGreaterThanOrEqual(100);
    expect(items).toHaveLength(8);
  }
  expect(profile.liked.items[0]).toMatchObject({
    reaction: said.slice(0, 150),
    isReactionCut: true,
  });
  const [content] = answer.content;
  const text = content?.type === 'text' ? content.text : '';
  expect(JSON.stringify(profile).length).toBeLessThanOrEqual(DATA_CEILING);
  expect(text.length).toBeLessThanOrEqual(TEXT_CEILING);
}, 60_000);

test('the text says where liked and disliked end, and names two ratings apart', async () => {
  const make = createExamples();
  const own = await openDatabase();
  const { library, taste } = createD1Storage(own.d1);
  const film = make.title();
  const filmStub = make.stub(film, { rating: 9 });
  const series = make.title({ kind: 'series', name: 'Orchard Street' });
  const seriesStub = make.stub(series, { status: 'dropped' });
  await saveAll(library, [
    make.creation({
      title: film,
      stub: filmStub,
      viewings: [make.viewing(filmStub, '2025-01-01', { rating: 5 })],
    }),
    make.creation({
      title: series,
      stub: seriesStub,
      viewings: [make.viewing(seriesStub, null, { seasonNumber: 2, rating: 3 })],
    }),
  ]);

  const answer = await getTasteProfileTool.call(
    { taste } as unknown as McpPorts,
    {
      app: { clientId: 'app', clientName: 'App', begunAt: new Date(0), scopes: ['library:read'] },
      note: () => {},
    },
    {},
    new AbortController().signal,
  );

  const [content] = answer.content;
  const text = content?.type === 'text' ? content.text : '';
  expect(text).toContain('Liked is rated 8 or above, and disliked 4 or below');
  expect(text).toContain('"titleRating":9,"viewingRating":5');
  expect(text).toContain('"seasonRating":3,"ratedSeason":2');
  expect(text).toContain('"viewingRating":5,"titleRating":9');
  await own.close();
}, 30_000);

/*
 * Fifty rules of the longest text are 30,000 characters in data and text already, so with
 * what says which is which this one answer goes a little over the 40,000 of any tool.
 */
test('the most rules there can be are all given, with the other lists left empty', async () => {
  const make = createExamples();
  const own = await openDatabase();
  const rules = Array.from({ length: 50 }, () => make.tasteRule({ text: said.slice(0, 300) }));
  const { library, taste } = createD1Storage(own.d1);
  const title = make.title();
  const stub = make.stub(title, { rating: 9, reaction: said });
  await saveAll(library, [make.creation({ tasteRules: rules }), make.creation({ title, stub })]);

  const answer = await getTasteProfileTool.call(
    { taste } as unknown as McpPorts,
    {
      app: { clientId: 'app', clientName: 'App', begunAt: new Date(0), scopes: ['library:read'] },
      note: () => {},
    },
    {},
    new AbortController().signal,
  );

  const profile = answer.structuredContent as Awaited<ReturnType<typeof readTasteProfile>>;
  expect(profile.rules.items).toHaveLength(50);
  expect(profile.liked).toEqual({ total: 1, items: [] });
  const [content] = answer.content;
  const heading = content?.type === 'text' ? content.text.split('\n')[0] : '';
  expect(heading).toContain('The taste rules took the room');
  // Each list has a tool that gives it, the turned down ones too.
  expect(heading).toContain('search_library');
  expect(heading).toContain('check_titles says whether a title was turned down');
  expect(JSON.stringify([answer.structuredContent, answer.content]).length).toBeLessThan(43_000);
  await own.close();
}, 30_000);
