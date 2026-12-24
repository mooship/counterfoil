import { afterEach, expect, expectTypeOf, test, vi } from 'vitest';
import { api, ask } from './api.ts';

const titleId = '01a2a558-f400-7001-8000-000000000000';
const key = { 'Idempotency-Key': 'one' };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A server that gives this answer, and notes what it was asked. */
function serverAnswering(respond: () => Response) {
  const fetch = vi.fn(async (_address: string, _request: RequestInit) => respond());
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

test('sends what a route takes, to where it is', async () => {
  const fetch = serverAnswering(() => Response.json({ isRepeat: false, items: [] }));

  await ask(api.viewings.$post({ json: { viewings: [{ titleId }] }, header: key }));

  const [address, request] = fetch.mock.lastCall ?? [];
  expect(address).toBe('/api/viewings');
  expect(request).toMatchObject({
    method: 'POST',
    body: `{"viewings":[{"titleId":"${titleId}"}]}`,
  });
  expect(Object.fromEntries(new Headers(request?.headers))).toEqual({
    'content-type': 'application/json',
    'idempotency-key': 'one',
  });
});

test('an answer has the types of the route, with dates as text', async () => {
  serverAnswering(() => Response.json({ items: [], next: null }));

  const answer = await ask(api.stubs.search.$post({ json: { text: 'paper' } }));

  expect(answer).toEqual({ ok: true, value: { items: [], next: null } });
  if (!answer.ok) throw new Error(answer.error.message);
  expectTypeOf(answer.value.next).toEqualTypeOf<string | null>();
  expectTypeOf<(typeof answer.value.items)[number]['stub']['updatedAt']>().toEqualTypeOf<string>();
});

test('a refused write is an answer, with the records as they are now', async () => {
  const items = [
    { ok: false, code: 'conflict', message: 'It changed.', current: [], blockedBy: null },
  ];
  serverAnswering(() => Response.json({ isRepeat: false, items }, { status: 409 }));

  const json = { stubs: [{ titleId, rating: 8 }] };
  const answer = await ask(api.stubs.$patch({ json, header: key }));

  expect(answer).toEqual({ ok: true, value: { isRepeat: false, items } });
  const [item] = answer.ok ? answer.value.items : [];
  if (item && !item.ok) expectTypeOf(item.message).toEqualTypeOf<string>();
});

test('a request that the server refused says why', async () => {
  const error = { code: 'not_signed_in', message: 'Sign in to continue.' };
  serverAnswering(() => Response.json({ error }, { status: 401 }));

  const answer = await ask(api['taste-profile'].$get());

  expect(answer).toEqual({ ok: false, error });
});

test('a failure of one route keeps its own type', async () => {
  const error = { code: 'held_by_another', message: 'It is there.', titleId };
  serverAnswering(() => Response.json({ error }, { status: 409 }));

  const json = { titleId, provider: 'wikidata', externalId: 'Q900001' } as const;
  const answer = await ask(api.titles.link.$post({ json }));

  if (answer.ok || !('titleId' in answer.error)) throw new Error('The title is not named');
  expectTypeOf(answer.error.titleId).toEqualTypeOf<string>();
  expect(answer.error.titleId).toBe(titleId);
});

test.for([
  ['the network fails', () => Promise.reject(new TypeError('Failed to fetch')), 'unreachable'],
  ['a page comes back', async () => new Response('<p>Busy</p>', { status: 502 }), 'bad_answer'],
  ['nothing comes back', async () => new Response('null'), 'bad_answer'],
] as const)('says so when %s', async ([, respond, code]) => {
  vi.stubGlobal('fetch', respond);

  const answer = await ask(api.changes.$get({ query: {} }));

  expect(answer).toMatchObject({ ok: false, error: { code } });
});

test('what a route does not take does not compile', () => {
  const viewings = { viewings: [{ titleId }] };
  const seen = { stubs: [{ titleId, status: 'seen' as const }] };

  expect([
    // @ts-expect-error A write needs its key.
    () => api.viewings.$post({ json: viewings }),
    // @ts-expect-error There is no such status.
    () => api.stubs.$patch({ json: seen, header: key }),
  ]).toHaveLength(2);
});
