import { afterEach, expect, test, vi } from 'vitest';
import { activeQuery, createQueryClient, sessionQuery, watchedQuery } from '../server/queries.ts';
import { openLibrary } from './open-library.ts';

const ACTIVE = '/api/stubs/search{"statuses":["watching","paused"]}';
const WATCHED = '/api/stubs/search{"statuses":["watched"],"order":"latest"}';
const page = () => Response.json({ items: [], next: null });

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.ahead;
});

test('what was asked for ahead is there before anything is drawn, and is asked for once', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  window.ahead = {
    '/api/auth/session': Promise.resolve(Response.json({})),
    [ACTIVE]: Promise.resolve(page()),
    [WATCHED]: Promise.resolve(page()),
  };
  const client = createQueryClient();

  await openLibrary(client);

  expect(client.getQueryData(sessionQuery.queryKey)).toBe('in');
  expect(client.getQueryData(activeQuery().queryKey)?.pages).toHaveLength(1);
  expect(client.getQueryData(watchedQuery(undefined, 'latest').queryKey)?.pages).toHaveLength(1);
  expect(fetch).not.toHaveBeenCalled();
});

test('without a session no answer about the library is taken in', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  window.ahead = {
    '/api/auth/session': Promise.resolve(new Response(null, { status: 204 })),
    [ACTIVE]: Promise.resolve(page()),
    [WATCHED]: Promise.resolve(page()),
  };
  const client = createQueryClient();

  await openLibrary(client);

  expect(client.getQueryData(sessionQuery.queryKey)).toBe('out');
  expect(client.getQueryData(activeQuery().queryKey)).toBeUndefined();
  expect(client.getQueryData(watchedQuery(undefined, 'latest').queryKey)).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});

test('what failed ahead is asked for again', async () => {
  const fetch = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  window.ahead = { '/api/auth/session': Promise.resolve(undefined) };
  const client = createQueryClient();

  await openLibrary(client);

  expect(fetch).toHaveBeenCalledWith('/api/auth/session', expect.anything());
  expect(client.getQueryData(sessionQuery.queryKey)).toBe('in');
});

test('an answer that is slow to come does not hold up the app', async () => {
  window.ahead = { '/api/auth/session': new Promise(() => {}) };
  const client = createQueryClient();

  await openLibrary(client);

  expect(client.getQueryData(sessionQuery.queryKey)).toBeUndefined();
});

test.for([
  ['says no', () => Promise.resolve(new Response(null, { status: 204 }))],
  ['cannot be checked', () => Promise.resolve(new Response(null, { status: 500 }))],
] as const)('what was asked for is dropped when the session %s', async ([, session]) => {
  vi.stubGlobal('fetch', vi.fn());
  window.ahead = {
    '/api/auth/session': session(),
    [ACTIVE]: Promise.resolve(page()),
    [WATCHED]: Promise.resolve(page()),
  };

  await openLibrary(createQueryClient());

  expect(window.ahead).toBeUndefined();
});
